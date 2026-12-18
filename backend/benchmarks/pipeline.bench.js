// "Where does the time go for one order?" Sends orders to a TRACED API (BENCH_TRACE=true) and reports, per order:
// the time in each pipeline stage, how many MongoDB commands it needed, and how long they took.
//   BENCH_TRACE=true RUNNER="node benchmarks/pipeline.bench.js --orders=300 --concurrency=1" benchmarks/scenario.sh pipeline-1vu
//   BENCH_TRACE=true RUNNER="node benchmarks/pipeline.bench.js --orders=600 --concurrency=20 --partition" benchmarks/scenario.sh pipeline-20vu-partitioned
// Tracing adds a little overhead: use these runs to see proportions, not to quote throughput.
import { parseArgs } from 'node:util';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { captureEnvironment } from './lib/environment.js';
import { saveResult } from './lib/results.js';
import { summarize, round } from './lib/stats.js';
import { mulberry32 } from './lib/workload.js';

const { values: args } = parseArgs({
  options: {
    orders: { type: 'string', default: '300' },
    concurrency: { type: 'string', default: '1' },
    partition: { type: 'boolean', default: false },
    warmup: { type: 'string', default: '60' },
    seed: { type: 'string', default: '1' },
    url: { type: 'string', default: process.env.WS_URL ?? 'http://localhost:4000' },
    label: { type: 'string', default: process.env.LABEL ?? 'pipeline' },
  },
});

const fixtures = JSON.parse(readFileSync(new URL('./fixtures.json', import.meta.url), 'utf8'));
const orders = Number(args.orders);
const concurrency = Number(args.concurrency);
const warmup = Number(args.warmup);
const seed = Number(args.seed);
const MARKET_SHARE = 0.15; // the same mix as benchmarks/k6/orders.js
const marketCount = fixtures.instruments.length;
const runId = Date.now();
const base = `${args.url}/api/v1`;
const metricsUrl = `${args.url}/internal/metrics/pipeline`;

// Identical to the k6 script, so the traced run sees the same kind of orders.
function buildRequest(iteration) {
  const random = mulberry32((seed * 1000003 + iteration) >>> 0);
  let trader = fixtures.traders[Math.floor(random() * fixtures.traders.length)];
  const marketIndex = Math.floor(random() * marketCount);
  const instrument = fixtures.instruments[marketIndex];
  if (args.partition) {
    // Assign every trader to exactly one market to avoid cross-market wallet contention.
    const pool = fixtures.traders.filter((_, index) => index % marketCount === marketIndex);
    trader = pool[Math.floor(random() * pool.length)] ?? trader;
  }
  const body = { instrumentId: instrument.id, side: random() < 0.5 ? 'BUY' : 'SELL', quantity: 1 + Math.floor(random() * 5) };
  if (random() < MARKET_SHARE) {
    body.type = 'MARKET';
  } else {
    body.type = 'LIMIT';
    const tick = instrument.tickSizePaise;
    const lowest = Math.ceil((instrument.faceValuePaise * 0.9) / tick) * tick;
    const steps = Math.floor((instrument.maxResalePricePaise - lowest) / tick);
    body.pricePaise = lowest + Math.floor(random() * (steps + 1)) * tick;
  }
  return { token: trader.token, body };
}

async function place(iteration, tag) {
  const { token, body } = buildRequest(iteration);
  const started = performance.now();
  const response = await fetch(`${base}/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'Idempotency-Key': `pl-${tag}-${iteration}` },
    body: JSON.stringify(body),
  });
  await response.arrayBuffer();
  return { status: response.status, ms: performance.now() - started };
}

async function runBatch(first, count, tag) {
  const latencies = [];
  const statuses = {};
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, count) }, async () => {
      while (next < count) {
        const iteration = first + next;
        next += 1;
        const { status, ms } = await place(iteration, tag);
        statuses[status] = (statuses[status] ?? 0) + 1;
        latencies.push(ms);
      }
    })
  );
  return { latencies, statuses };
}

const probe = await (await fetch(metricsUrl)).json();
if (!probe.enabled) {
  console.error('The API is not tracing. Start it with BENCH_TRACE=true (scenario.sh passes it through from your terminal).');
  process.exit(1);
}

console.log(`Warm-up: ${warmup} orders (not recorded)...`);
await runBatch(0, warmup, `${runId}-warm`);
await fetch(`${metricsUrl}/reset`, { method: 'POST' });

console.log(`Measuring ${orders} orders, ${concurrency} at a time...`);
const started = performance.now();
const { latencies, statuses } = await runBatch(warmup, orders, `${runId}-run`);
const wallSeconds = (performance.now() - started) / 1000;
const snapshot = await (await fetch(metricsUrl)).json();

const roundAll = (summary) => Object.fromEntries(Object.entries(summary).map(([key, value]) => [key, round(value, 2)]));
const handlerKey = Object.keys(snapshot.http).find((key) => /^POST .*\/orders$/.test(key));
const mongo = snapshot.mongo;
const results = {
  orders,
  wallSeconds: round(wallSeconds, 2),
  ordersPerSec: round(orders / wallSeconds, 1),
  statuses,
  clientMs: roundAll(summarize(latencies)),
  serverHandlerMs: handlerKey ? snapshot.http[handlerKey] : null,
  stages: snapshot.stages,
  mongo: {
    commands: mongo.commands,
    totalMs: round(mongo.totalMs, 1),
    commandsPerOrder: round(mongo.commands / orders, 1),
    msPerOrder: round(mongo.totalMs / orders, 1),
    byCommand: mongo.byCommand,
    failures: mongo.failures ?? {},
  },
};

console.log(`\n${orders} orders in ${results.wallSeconds} s = ${results.ordersPerSec} orders/s. Statuses:`, statuses);
console.log(`Client latency p50 ${results.clientMs.p50} ms, p95 ${results.clientMs.p95} ms`);
if (results.serverHandlerMs) console.log(`Server-side handler p50 ${results.serverHandlerMs.p50} ms, p95 ${results.serverHandlerMs.p95} ms`);
console.log(`MongoDB: ${results.mongo.commandsPerOrder} commands per order, ${results.mongo.msPerOrder} ms per order spent in them (summed)`);
console.log('Failed MongoDB commands by error:', mongo.failures ?? {});
console.log();
console.table(Object.entries(snapshot.stages).map(([stage, s]) => ({ stage, count: s.count, mean: s.mean, p50: s.p50, p95: s.p95, p99: s.p99 })));
console.table(Object.entries(mongo.byCommand).map(([command, c]) => ({ command, 'per order': round(c.count / orders, 2), 'ms per order': round(c.totalMs / orders, 2), failed: c.failed })));

const saved = saveResult('pipeline', { environment: captureEnvironment(), config: { orders, concurrency, warmup, seed, partition: args.partition, traced: true }, results }, args.label);
console.log(`Saved ${saved.file}`);
process.exit(0);
