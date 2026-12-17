// Query plans and timings on the benchmark database (run it after an HTTP load test and BEFORE any WebSocket reset,
// so there is real data), plus how long it takes to rebuild an order book from the database.
//   npm run bench:db   (with benchmarks/bench.env loaded)
import { parseArgs } from 'node:util';
import { existsSync, readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { env } from '../src/config/env.js';
import { connectDb, disconnectDb, initModels } from '../src/config/db.js';
import { Order } from '../src/modules/orders/order.model.js';
import { Trade } from '../src/modules/orders/trade.model.js';
import { Instrument } from '../src/modules/assets/instrument.model.js';
import { AssetUnit } from '../src/modules/assets/assetUnit.model.js';
import { Wallet } from '../src/modules/wallet/wallet.model.js';
import { LedgerEntry, LedgerTransaction } from '../src/modules/ledger/ledger.model.js';
import { ACTIVE_STATUSES } from '../src/modules/orders/orders.constants.js';
import { ACCOUNT } from '../src/modules/ledger/accounts.js';
import { getMarketState, resetAllMarkets } from '../src/modules/orders/marketState.js';
import { assertSafeBenchmarkUri, assertSafeBenchmarkConnection } from './lib/dbSafety.js';
import { captureEnvironment } from './lib/environment.js';
import { saveResult } from './lib/results.js';
import { summarize, median, round } from './lib/stats.js';

const { values: args } = parseArgs({
  options: {
    iterations: { type: 'string', default: '200' },
    rebuildSizes: { type: 'string', default: '1000,10000,50000' },
    label: { type: 'string', default: 'db' },
  },
});
const iterations = Number(args.iterations);
const ObjectId = Order.base.Types.ObjectId;

function collectStages(node, found = new Set()) {
  if (Array.isArray(node)) node.forEach((item) => collectStages(item, found));
  else if (node && typeof node === 'object') {
    if (typeof node.stage === 'string') found.add(node.stage);
    Object.values(node).forEach((value) => collectStages(value, found));
  }
  return found;
}

/** Stage names of the plan MongoDB actually chose (not rejected candidates). */
function winningStages(explain) {
  const planner = explain.queryPlanner ?? explain.stages?.[0]?.$cursor?.queryPlanner;
  return [...collectStages(planner?.winningPlan ?? explain)];
}

async function timeIt(run) {
  for (let i = 0; i < Math.min(20, iterations); i += 1) await run(); // warm-up
  const samples = [];
  for (let i = 0; i < iterations; i += 1) {
    const start = performance.now();
    await run();
    samples.push(performance.now() - start);
  }
  const s = summarize(samples);
  return { p50: round(s.p50, 3), p95: round(s.p95, 3), p99: round(s.p99, 3), max: round(s.max, 3) };
}

async function benchmarkQueries() {
  const fixturesUrl = new URL('./fixtures.json', import.meta.url);
  if (!existsSync(fixturesUrl)) {
    throw new Error('benchmarks/fixtures.json was not found. Run an HTTP scenario (or bench:setup with bench.env) before bench:db.');
  }
  const fixtures = JSON.parse(readFileSync(fixturesUrl, 'utf8'));
  const userId = fixtures.traders[0].id;
  const instrumentId = fixtures.instruments[0].id;
  const since = new Date(Date.now() - 24 * 3600 * 1000);
  const oid = new ObjectId(instrumentId);

  const queries = [
    { name: 'my open orders', build: () => Order.find({ userId, status: { $in: ACTIVE_STATUSES } }).sort({ _id: -1 }).limit(21) },
    { name: 'my order history', build: () => Order.find({ userId }).sort({ _id: -1 }).limit(21) },
    { name: 'active orders of a market (book rebuild)', build: () => Order.find({ instrumentId, status: { $in: ACTIVE_STATUSES } }).sort({ sequence: 1 }) },
    { name: 'latest order sequence of a market', build: () => Order.findOne({ instrumentId }).sort({ sequence: -1 }).select('sequence') },
    { name: 'recent trades of a market', build: () => Trade.find({ instrumentId }).sort({ sequence: -1 }).limit(31) },
    { name: 'my trades (buyer or seller)', build: () => Trade.find({ $or: [{ buyerId: userId }, { sellerId: userId }] }).sort({ _id: -1 }).limit(21) },
    { name: 'wallet history', build: () => LedgerEntry.find({ account: { $in: [ACCOUNT.userAvailable(userId), ACCOUNT.userLocked(userId)] } }).sort({ _id: -1 }).limit(21) },
    { name: 'tickets to lock for a sell order', build: () => AssetUnit.find({ ownerId: userId, instrumentId, status: 'OWNED' }).sort({ _id: 1 }).limit(5) },
    { name: 'wallet balance', build: () => Wallet.findOne({ userId }) },
    {
      name: '24h ticker statistics (aggregation)',
      aggregate: true,
      build: () =>
        Trade.aggregate([
          { $match: { instrumentId: oid, source: 'REAL', executedAt: { $gte: since } } },
          { $group: { _id: null, high: { $max: '$pricePaise' }, low: { $min: '$pricePaise' }, units: { $sum: '$quantity' } } },
        ]),
    },
  ];

  const results = [];
  for (const query of queries) {
    const explain = await query.build().explain('executionStats');
    const stats = explain.executionStats ?? explain.stages?.[0]?.$cursor?.executionStats ?? {};
    const stages = winningStages(explain);
    const timing = await timeIt(async () => (query.aggregate ? query.build() : query.build().lean()));
    results.push({
      name: query.name,
      usesIndex: stages.includes('IXSCAN') || stages.includes('EXPRESS_IXSCAN') || stages.includes('IDHACK'),
      collectionScan: stages.includes('COLLSCAN'),
      inMemorySort: stages.includes('SORT'),
      stages,
      docsExamined: stats.totalDocsExamined ?? null,
      keysExamined: stats.totalKeysExamined ?? null,
      returned: stats.nReturned ?? null,
      timeMs: timing,
    });
  }
  return results;
}

/** How long it takes to rebuild one market's order book from the database (what restart recovery does). */
async function benchmarkRebuild(sizes) {
  const template = await Instrument.findOne().lean();
  if (!template) {
    throw new Error('No instruments found in darkhold_bench. Run an HTTP scenario before bench:db.');
  }
  const scratch = await Instrument.create({
    code: 'BENCH-SCRATCH',
    name: 'Scratch market for rebuild timing',
    categoryId: template.categoryId,
    faceValuePaise: 200_000,
  });
  const results = [];
  try {
    for (const size of sizes) {
      await Order.collection.deleteMany({ instrumentId: scratch._id });
      const now = new Date();
      for (let start = 0; start < size; start += 10_000) {
        const docs = [];
        for (let i = start; i < Math.min(size, start + 10_000); i += 1) {
          const buy = i % 2 === 0;
          const level = i % 200;
          docs.push({
            userId: new ObjectId(), instrumentId: scratch._id, side: buy ? 'BUY' : 'SELL', type: 'LIMIT',
            pricePaise: buy ? 190_000 - level * 100 : 210_000 + level * 100, quantity: 5, filledQuantity: 0,
            status: 'OPEN', cancelReason: null, sequence: i + 1, reservePricePaise: buy ? 190_000 - level * 100 : null,
            createdAt: now, updatedAt: now,
          });
        }
        await Order.collection.insertMany(docs);
      }
      const times = [];
      for (let run = 0; run < 5; run += 1) {
        resetAllMarkets();
        const start = performance.now();
        await getMarketState(String(scratch._id));
        times.push(performance.now() - start);
      }
      results.push({ activeOrders: size, rebuildMs: { median: round(median(times), 1), min: round(Math.min(...times), 1), max: round(Math.max(...times), 1) } });
    }
  } finally {
    await Order.collection.deleteMany({ instrumentId: scratch._id });
    await Instrument.deleteOne({ _id: scratch._id });
    resetAllMarkets();
  }
  return results;
}

let connected = false;
try {
  assertSafeBenchmarkUri(env.MONGODB_URI);

  await connectDb();
  connected = true;
  await initModels();

  assertSafeBenchmarkConnection(Order.db.name, env.MONGODB_URI);

  const buildInfo = await Order.db.db.admin().command({ buildInfo: 1 });
  const volume = {
    orders: await Order.estimatedDocumentCount(),
    trades: await Trade.estimatedDocumentCount(),
    ledgerTransactions: await LedgerTransaction.estimatedDocumentCount(),
    ledgerEntries: await LedgerEntry.estimatedDocumentCount(),
    assetUnits: await AssetUnit.estimatedDocumentCount(),
  };
  console.log('Data volume:', volume);

  const queries = await benchmarkQueries();
  console.table(queries.map((q) => ({ query: q.name, index: q.usesIndex, collscan: q.collectionScan, 'in-mem sort': q.inMemorySort, examined: q.docsExamined, returned: q.returned, 'p50 ms': q.timeMs.p50, 'p99 ms': q.timeMs.p99 })));

  const rebuild = await benchmarkRebuild(args.rebuildSizes.split(',').map(Number));
  console.table(rebuild.map((r) => ({ 'active orders': r.activeOrders, 'rebuild ms (median)': r.rebuildMs.median })));

  const saved = saveResult('db', {
    environment: captureEnvironment(),
    config: { iterations, database: Order.db.name },
    mongoVersion: buildInfo.version,
    dataVolume: volume,
    queries,
    rebuild,
  }, args.label);
  console.log(`Saved ${saved.file}\nNow run:  npm run bench:report`);
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  if (connected) await disconnectDb();
}
