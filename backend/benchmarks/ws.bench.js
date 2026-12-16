// Scenario 6: many concurrent WebSocket connections, and how long a book update takes to reach them.
//   Unix:       RUNNER="node benchmarks/ws.bench.js --connections=1000 --workers=4 --messages=200 --rate=20" benchmarks/scenario.sh ws-1000
//   PowerShell: $env:RUNNER="node benchmarks/ws.bench.js --connections=1000 --workers=4 --messages=200 --rate=20"; .\benchmarks\scenario.ps1 ws-1000
// Delay measured: from the moment the order request is sent until a subscriber receives the resulting book:update.
import { parseArgs } from 'node:util';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { Worker } from 'node:worker_threads';
import { captureEnvironment } from './lib/environment.js';
import { saveResult } from './lib/results.js';
import { summarize, round } from './lib/stats.js';

const { values: args } = parseArgs({
  options: {
    connections: { type: 'string', default: '500' },
    workers: { type: 'string', default: '4' },
    messages: { type: 'string', default: '200' },
    rate: { type: 'string', default: '20' }, // orders placed per second while measuring
    url: { type: 'string', default: process.env.WS_URL ?? 'http://localhost:4000' },
    anonymous: { type: 'boolean', default: false },
    label: { type: 'string', default: process.env.LABEL ?? 'ws' },
  },
});

const fixtures = JSON.parse(readFileSync(new URL('./fixtures.json', import.meta.url), 'utf8'));
const connections = Number(args.connections);
const workerCount = Math.max(1, Math.min(Number(args.workers), connections));
const T0 = process.hrtime.bigint();
const now = () => Number(process.hrtime.bigint() - T0);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const ms = (summary) => Object.fromEntries(Object.entries(summary).map(([k, v]) => [k, round(v, 2)]));

const market = fixtures.instruments[0];
const seller = fixtures.traders[0];
const tokens = args.anonymous ? [] : fixtures.traders.map((t) => t.token);

async function serverMemory() {
  try {
    const body = await (await fetch(`${args.url}/internal/metrics`)).json();
    return body.memory.rssMB;
  } catch {
    return null;
  }
}

function startWorker(index, count) {
  const worker = new Worker(new URL('./ws.worker.js', import.meta.url), {
    workerData: { url: args.url, tokens, count, offset: index * 997, instrumentId: market.id, t0: T0.toString(), connectTimeoutMs: 15_000, batch: 50 },
  });
  const waiting = {};
  worker.on('message', (message) => waiting[message.type]?.(message));
  const wait = (type) =>
    new Promise((resolve, reject) => {
      waiting[type] = resolve;
      worker.once('error', reject);
    });
  return { worker, ready: wait('ready'), wait };
}

const rssBefore = await serverMemory();
console.log(`Opening ${connections} WebSocket connections with ${workerCount} worker threads...`);
const shares = Array.from({ length: workerCount }, (_, i) => Math.floor(connections / workerCount) + (i < connections % workerCount ? 1 : 0));
const handles = shares.map((count, index) => startWorker(index, count));
const ready = await Promise.all(handles.map((h) => h.ready));
const connected = ready.reduce((sum, r) => sum + r.connected, 0);
const failed = ready.reduce((sum, r) => sum + r.failed, 0);
const connectMs = ready.flatMap((r) => r.connectMs);
const joinMs = ready.flatMap((r) => r.joinMs);
const rssAfterConnect = await serverMemory();
console.log(`Connected: ${connected}, failed: ${failed}.`);
if (failed > 0) console.log('Tip: failed connections are often caused by OS descriptor/socket limits or server connection backlog.');

// Publish orders that rest in the book at unique prices, so each book:update identifies the order that caused it.
const maxSteps = Math.floor((market.maxResalePricePaise - market.minPricePaise) / market.tickSizePaise) + 1;
const messages = Math.min(Number(args.messages), maxSteps, fixtures.config.unitsPerTrader);
const interval = 1000 / Number(args.rate);
const sentAt = new Map();
const orderMs = [];
let refused = 0;
const runId = Date.now();
const resultWaits = handles.map((h) => h.wait('result'));

console.log(`Placing ${messages} orders at about ${args.rate} per second...`);
const publishStart = performance.now();
for (let i = 0; i < messages; i += 1) {
  const wait = publishStart + i * interval - performance.now();
  if (wait > 0) await sleep(wait);
  const price = market.maxResalePricePaise - i * market.tickSizePaise;
  const sent = now();
  sentAt.set(price, sent);
  const response = await fetch(`${args.url}/api/v1/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${seller.token}`, 'Idempotency-Key': `ws-${runId}-${i}` },
    body: JSON.stringify({ instrumentId: market.id, side: 'SELL', type: 'LIMIT', pricePaise: price, quantity: 1 }),
  });
  orderMs.push((now() - sent) / 1e6);
  if (response.status !== 201) refused += 1;
  await response.arrayBuffer();
}
const publishSeconds = (performance.now() - publishStart) / 1000;
await sleep(3000); // let the last updates arrive
const rssAfterMessages = await serverMemory();

handles.forEach((h) => h.worker.postMessage({ type: 'finish' }));
const finished = await Promise.all(resultWaits);

const deliveryMs = [];
for (const result of finished) {
  for (let k = 0; k < result.recvPrices.length; k += 1) {
    const sent = sentAt.get(result.recvPrices[k]);
    if (sent !== undefined) deliveryMs.push((result.recvTimes[k] - sent) / 1e6);
  }
}
const accepted = messages - refused;
const expected = connected * accepted;

const payload = {
  environment: captureEnvironment(),
  config: { connections, workers: workerCount, messages, targetOrdersPerSec: Number(args.rate), authenticated: !args.anonymous },
  results: {
    connections: { requested: connections, connected, failed, failedPercent: round((100 * failed) / connections, 2), droppedDuringTest: finished.reduce((s, r) => s + r.dropped, 0) },
    connectMs: ms(summarize(connectMs)),
    joinMs: ms(summarize(joinMs)),
    publishing: { ordersAccepted: accepted, ordersRefused: refused, achievedOrdersPerSec: round(messages / publishSeconds, 1), orderHttpMs: ms(summarize(orderMs)) },
    delivery: {
      expectedMessages: expected,
      deliveredMessages: deliveryMs.length,
      lossPercent: expected > 0 ? round(100 * (1 - deliveryMs.length / expected), 3) : null,
      latencyMs: ms(summarize(deliveryMs)),
    },
    serverRssMB: { beforeConnections: rssBefore, afterConnections: rssAfterConnect, afterMessages: rssAfterMessages },
    serverMemoryPerConnectionKB: rssBefore !== null && rssAfterConnect !== null && connected > 0 ? round(((rssAfterConnect - rssBefore) * 1024) / connected, 1) : null,
  },
};
const saved = saveResult('ws', payload, args.label);
console.log(JSON.stringify(payload.results, null, 2));
console.log(`\nSaved ${saved.file}`);
process.exit(0);
