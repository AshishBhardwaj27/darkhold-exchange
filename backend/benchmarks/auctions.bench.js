// Auction benchmarks against a running API (use benchmarks/scenario.sh so each run gets a fresh database and server):
//   RUNNER="node benchmarks/auctions.bench.js --mode=race --rounds=30 --buyers=10" benchmarks/scenario.sh a1-race-10-buyers-r1
//   RUNNER="node benchmarks/auctions.bench.js --mode=throughput --auctions=300 --concurrency=10" benchmarks/scenario.sh a4-sales-r1
//   RUNNER="node benchmarks/auctions.bench.js --mode=expiry --auctions=300" benchmarks/scenario.sh a6-expiry-r1
// Add BENCH_TRACE=true in front to also record MongoDB command counts and write conflicts (adds a little overhead).
import { parseArgs } from 'node:util';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { connectDb, disconnectDb, initModels } from '../src/config/db.js';
import { Auction } from '../src/modules/auctions/auction.model.js';
import { verifyExchangeInvariants } from '../src/modules/orders/orders.invariants.js';
import { captureEnvironment } from './lib/environment.js';
import { saveResult } from './lib/results.js';
import { summarize, round } from './lib/stats.js';
import { mulberry32 } from './lib/workload.js';
import { auctionTermsFor, pickParticipants, summarizeRace, expiryLag } from './lib/auctionWorkload.js';

const { values: args } = parseArgs({
  options: {
    mode: { type: 'string' },
    rounds: { type: 'string', default: '30' },
    buyers: { type: 'string', default: '10' },
    auctions: { type: 'string', default: '300' },
    concurrency: { type: 'string', default: '10' },
    warmup: { type: 'string' },
    seed: { type: 'string', default: '1' },
    label: { type: 'string', default: process.env.LABEL ?? 'auctions' },
  },
});
if (!['race', 'throughput', 'expiry'].includes(args.mode)) {
  console.error('Pass --mode=race, --mode=throughput or --mode=expiry');
  process.exit(1);
}

const fixtures = JSON.parse(readFileSync(new URL('./fixtures.json', import.meta.url), 'utf8'));
const { traders, instruments } = fixtures;
const seed = Number(args.seed);
const warmup = Number(args.warmup ?? { race: 3, throughput: 30, expiry: 0 }[args.mode]);
const base = process.env.BASE_URL ?? 'http://localhost:4000/api/v1';
const root = process.env.WS_URL ?? 'http://localhost:4000';
const runId = Date.now();
let keyCounter = 0;
const newKey = (tag) => `auc-${runId}-${tag}-${keyCounter++}`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function call(method, path, token, { body, key } = {}) {
  const headers = { Authorization: `Bearer ${token}` };
  if (body) headers['Content-Type'] = 'application/json';
  if (key) headers['Idempotency-Key'] = key;
  const started = performance.now();
  const response = await fetch(`${base}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await response.text();
  const ms = performance.now() - started;
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* not JSON: leave it null */
  }
  return { status: response.status, ms, body: json, code: json?.error?.code ?? null };
}

const createAuction = (seller, instrument, kind) =>
  call('POST', '/auctions', traders[seller].token, { body: auctionTermsFor(instrument, kind), key: newKey('create') });
const acceptAuction = (buyer, id) => call('POST', `/auctions/${id}/accept`, traders[buyer].token, { key: newKey('accept') });
const countFailure = (failures, outcome, step) => {
  const key = `${step} ${outcome.status} ${outcome.code ?? 'no code'}`;
  failures[key] = (failures[key] ?? 0) + 1;
};

async function pool(items, size, work) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const item = items[next];
        next += 1;
        await work(item);
      }
    })
  );
}

// Tracing is optional: the server only records anything when started with BENCH_TRACE=true.
async function traceStart() {
  try {
    const status = await (await fetch(`${root}/internal/metrics/pipeline`)).json();
    if (!status.enabled) return false;
    await fetch(`${root}/internal/metrics/pipeline/reset`, { method: 'POST' });
    return true;
  } catch {
    return false;
  }
}
const traceStop = async () => (await fetch(`${root}/internal/metrics/pipeline`)).json();

// ---------------------------------------------------------------- race
async function runRace() {
  const rounds = Number(args.rounds);
  const buyers = Number(args.buyers);
  const random = mulberry32(seed);
  const done = [];
  let traced = false;

  for (let r = 0; r < warmup + rounds; r += 1) {
    if (r === warmup) traced = await traceStart();
    const people = pickParticipants(random, traders.length, buyers);
    const instrument = instruments[r % instruments.length];
    const created = await createAuction(people.seller, instrument, 'steady');
    if (created.status !== 201) throw new Error(`Could not create an auction: ${created.status} ${created.code}`);

    const started = performance.now();
    const outcomes = await Promise.all(people.buyers.map((buyer) => acceptAuction(buyer, created.body.auction.id)));
    const roundMs = performance.now() - started;
    if (r >= warmup) done.push({ roundMs, outcomes: outcomes.map(({ status, code, ms }) => ({ status, code, ms })) });
  }
  const race = summarizeRace(done);
  console.log(`\n${race.exactlyOneWinner} of ${race.rounds} rounds had exactly one winner. Round time p50 ${round(race.roundMs.p50, 1)} ms, p95 ${round(race.roundMs.p95, 1)} ms.`);
  if (race.anomalies.length > 0) console.log('!! ROUNDS WITHOUT EXACTLY ONE WINNER:', race.anomalies);
  if (Object.keys(race.unexpected).length > 0) console.log('!! UNEXPECTED RESPONSES:', race.unexpected);
  return { race, trace: traced ? await traceStop() : null };
}

// ---------------------------------------------------------------- throughput
async function runThroughput() {
  const count = Number(args.auctions);
  const concurrency = Number(args.concurrency);
  const random = mulberry32(seed);
  const plan = Array.from({ length: warmup + count }, (_, i) => ({ ...pickParticipants(random, traders.length, 1), instrument: instruments[i % instruments.length] }));

  const createMs = [];
  const acceptMs = [];
  const failures = {};
  let completed = 0;

  const sale = async (item, record) => {
    const created = await createAuction(item.seller, item.instrument, 'steady');
    if (record) createMs.push(created.ms);
    if (created.status !== 201) return record && countFailure(failures, created, 'create');
    const bought = await acceptAuction(item.buyers[0], created.body.auction.id);
    if (record) acceptMs.push(bought.ms);
    if (bought.status !== 201) return record && countFailure(failures, bought, 'accept');
    if (record) completed += 1;
    return undefined;
  };

  await pool(plan.slice(0, warmup), concurrency, (item) => sale(item, false));
  const traced = await traceStart();
  const started = performance.now();
  await pool(plan.slice(warmup), concurrency, (item) => sale(item, true));
  const wallSeconds = (performance.now() - started) / 1000;
  const snapshot = traced ? await traceStop() : null;

  const results = {
    auctionsAttempted: count,
    auctionsCompleted: completed,
    wallSeconds: round(wallSeconds, 2),
    auctionsPerSec: round(completed / wallSeconds, 1),
    requestsPerSec: round((createMs.length + acceptMs.length) / wallSeconds, 1),
    createMs: summarize(createMs),
    acceptMs: summarize(acceptMs),
    failures,
    trace: snapshot && {
      commandsPerSale: completed > 0 ? round(snapshot.mongo.commands / completed, 1) : null,
      mongoMsPerSale: completed > 0 ? round(snapshot.mongo.totalMs / completed, 1) : null,
      writeConflicts: snapshot.mongo.failures?.WriteConflict ?? 0,
      failedCommands: snapshot.mongo.failures ?? {},
      byCommand: snapshot.mongo.byCommand,
      handlerMs: Object.fromEntries(Object.entries(snapshot.http).filter(([route]) => route.includes('/auctions'))),
    },
  };
  console.log(`\n${completed} of ${count} sales completed in ${results.wallSeconds} s = ${results.auctionsPerSec} sales/s.`);
  console.log(`Create p50 ${round(results.createMs.p50, 1)} ms, p95 ${round(results.createMs.p95, 1)} ms. Buy p50 ${round(results.acceptMs.p50, 1)} ms, p95 ${round(results.acceptMs.p95, 1)} ms.`);
  if (Object.keys(failures).length > 0) console.log('!! FAILURES:', failures);
  return results;
}

// ---------------------------------------------------------------- expiry
async function runExpiry() {
  const count = Number(args.auctions);
  const concurrency = Number(args.concurrency);
  const random = mulberry32(seed);
  const plan = Array.from({ length: count }, (_, i) => ({ seller: Math.floor(random() * traders.length), instrument: instruments[i % instruments.length] }));

  const ids = [];
  const failures = {};
  const started = performance.now();
  await pool(plan, concurrency, async (item) => {
    const created = await createAuction(item.seller, item.instrument, 'quick');
    if (created.status === 201) ids.push(created.body.auction.id);
    else countFailure(failures, created, 'create');
  });
  const createSeconds = (performance.now() - started) / 1000;
  console.log(`\nCreated ${ids.length} auctions in ${round(createSeconds, 1)} s. They last 10 seconds; waiting for the server to close them...`);

  const giveUpAt = Date.now() + 180_000;
  let remaining = ids.length;
  while (Date.now() < giveUpAt) {
    remaining = await Auction.countDocuments({ _id: { $in: ids }, status: 'ACTIVE' });
    if (remaining === 0) break;
    await sleep(250);
  }
  const docs = await Auction.find({ _id: { $in: ids } }).select('status endsAt closedAt').lean();
  const expiry = expiryLag(docs);
  console.log(`${expiry.expired} of ${expiry.total} closed. Closing delay p50 ${round(expiry.lagMs.p50 / 1000, 2)} s, p95 ${round(expiry.lagMs.p95 / 1000, 2)} s, max ${round(expiry.lagMs.max / 1000, 2)} s.`);
  if (remaining > 0) console.log(`!! ${remaining} auctions were still ACTIVE after waiting`);
  return { createdAuctions: ids.length, createSeconds: round(createSeconds, 2), failures, stillActive: remaining, expiry };
}

// ---------------------------------------------------------------- main
try {
  await connectDb();
  await initModels();
  const modeResults = await { race: runRace, throughput: runThroughput, expiry: runExpiry }[args.mode]();

  // Everything has finished: check the whole exchange (ledger, tickets, markets, auctions).
  const invariants = await verifyExchangeInvariants();
  if (!invariants.ok) console.log('!! EXCHANGE INVARIANTS FAILED:', invariants.problems.slice(0, 5));
  else console.log('Exchange invariants: healthy.');

  const saved = saveResult(
    'auctions',
    {
      environment: captureEnvironment(),
      config: {
        mode: args.mode, rounds: Number(args.rounds), buyers: Number(args.buyers), auctions: Number(args.auctions),
        concurrency: Number(args.concurrency), warmup, seed, traders: traders.length, instruments: instruments.length,
      },
      results: { ...modeResults, invariants: { ok: invariants.ok, problems: invariants.problems.slice(0, 10) } },
    },
    args.label
  );
  console.log(`Saved ${saved.file}`);
} finally {
  await disconnectDb();
}
process.exit(0);