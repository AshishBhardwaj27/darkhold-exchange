// Order-placement load test. Scenarios are chosen with MODE:
//   iterations : a fixed number of orders (ORDERS), sent by VUS parallel users          (scenarios 1-3)
//   vus        : VUS users each sending orders back to back for DURATION                (scenario 4)
//   rate       : RATE new orders per second for DURATION, whatever it takes             (scenario 5)
// The k-th request is always the same for a given SEED, so runs are comparable.
import http from 'k6/http';
import exec from 'k6/execution';
import { Counter, Trend } from 'k6/metrics';
import { SharedArray } from 'k6/data';

const FIXTURES = new SharedArray('fixtures', () => [JSON.parse(open('../fixtures.json'))])[0];

const MODE = __ENV.MODE || 'rate';
const BASE = __ENV.BASE_URL || 'http://localhost:4000/api/v1';
const SEED = Number(__ENV.SEED || 1);
const RUN_ID = __ENV.RUN_ID || 'run';
const MARKET_SHARE = Number(__ENV.MARKET_SHARE || 0.15);

const SCENARIOS = {
  iterations: { executor: 'shared-iterations', vus: Number(__ENV.VUS || 20), iterations: Number(__ENV.ORDERS || 1000), maxDuration: __ENV.MAX_DURATION || '15m' },
  vus: { executor: 'constant-vus', vus: Number(__ENV.VUS || 100), duration: __ENV.DURATION || '30s' },
  rate: {
    executor: 'constant-arrival-rate',
    rate: Number(__ENV.RATE || 500),
    timeUnit: '1s',
    duration: __ENV.DURATION || '30s',
    preAllocatedVUs: Number(__ENV.PRE_VUS || 200),
    maxVUs: Number(__ENV.MAX_VUS || 2000),
  },
};
if (!SCENARIOS[MODE]) throw new Error(`MODE must be one of: ${Object.keys(SCENARIOS).join(', ')}`);

export const options = {
  scenarios: { orders: SCENARIOS[MODE] },
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

// 201 (accepted) and 422 (refused by a business rule, e.g. not enough funds) are expected answers.
// Anything else (5xx, 429, 503, timeouts) counts as a failed request.
http.setResponseCallback(http.expectedStatuses(201, 422));

const submitted = new Counter('orders_submitted');
const accepted = new Counter('orders_accepted');
const rejected = new Counter('orders_rejected_by_rules');
const rateLimited = new Counter('orders_rate_limited');
const failed = new Counter('orders_failed');
const filled = new Counter('orders_filled');
const tradesExecuted = new Counter('trades_executed');
const orderMs = new Trend('order_ms', true);

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a += 0x6d2b79f5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildRequest(iteration) {
  const random = mulberry32((SEED * 1000003 + iteration) >>> 0);
  const trader = FIXTURES.traders[Math.floor(random() * FIXTURES.traders.length)];
  const instrument = FIXTURES.instruments[Math.floor(random() * FIXTURES.instruments.length)];
  const body = {
    instrumentId: instrument.id,
    side: random() < 0.5 ? 'BUY' : 'SELL',
    quantity: 1 + Math.floor(random() * 5),
  };
  if (random() < MARKET_SHARE) {
    body.type = 'MARKET';
  } else {
    // a price between 90% of face value and the collar cap, on the price step
    body.type = 'LIMIT';
    const tick = instrument.tickSizePaise;
    const lowest = Math.ceil((instrument.faceValuePaise * 0.9) / tick) * tick;
    const steps = Math.floor((instrument.maxResalePricePaise - lowest) / tick);
    body.pricePaise = lowest + Math.floor(random() * (steps + 1)) * tick;
  }
  return { token: trader.token, body };
}

export default function () {
  const iteration = exec.scenario.iterationInTest;
  const request = buildRequest(iteration);
  const response = http.post(`${BASE}/orders`, JSON.stringify(request.body), {
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${request.token}`,
      'Idempotency-Key': `k6-${RUN_ID}-${iteration}`,
    },
    tags: { name: 'POST /orders' },
    timeout: '60s',
  });

  submitted.add(1);
  if (response.status === 201) {
    accepted.add(1);
    orderMs.add(response.timings.duration);
    const result = response.json();
    tradesExecuted.add(result.trades.length); // each trade appears in exactly one response: its taker's
    if (result.order.status === 'FILLED') filled.add(1);
  } else if (response.status === 422) {
    rejected.add(1);
  } else if (response.status === 429) {
    rateLimited.add(1);
  } else {
    failed.add(1);
  }
}

// ---- results ----
const count = (metric) => (metric && metric.values && metric.values.count) || 0;
const stat = (metric, key) => (metric && metric.values && metric.values[key] !== undefined ? metric.values[key] : null);
const round = (value, digits) => (value === null ? null : Math.round(value * 10 ** digits) / 10 ** digits);
const trend = (metric) => ({
  avg: round(stat(metric, 'avg'), 2),
  p50: round(stat(metric, 'med'), 2),
  p90: round(stat(metric, 'p(90)'), 2),
  p95: round(stat(metric, 'p(95)'), 2),
  p99: round(stat(metric, 'p(99)'), 2),
  max: round(stat(metric, 'max'), 2),
});

export function handleSummary(data) {
  const m = data.metrics;
  const durationSec = data.state && data.state.testRunDurationMs ? data.state.testRunDurationMs / 1000 : null;
  const summary = {
    durationSec: round(durationSec, 2),
    requests: count(m.http_reqs),
    requestsPerSec: round(stat(m.http_reqs, 'rate'), 1),
    iterations: count(m.iterations),
    droppedIterations: count(m.dropped_iterations),
    ordersSubmitted: count(m.orders_submitted),
    ordersAccepted: count(m.orders_accepted),
    ordersRejected: count(m.orders_rejected_by_rules),
    ordersRateLimited: count(m.orders_rate_limited),
    ordersFailed: count(m.orders_failed),
    ordersFilled: count(m.orders_filled),
    tradesExecuted: count(m.trades_executed),
    latencyMs: trend(m.http_req_duration),
    orderLatencyMs: trend(m.order_ms),
  };
  const payload = {
    kind: 'http',
    label: __ENV.LABEL || MODE,
    config: {
      mode: MODE,
      seed: SEED,
      marketShare: MARKET_SHARE,
      traders: FIXTURES.traders.length,
      instruments: FIXTURES.instruments.length,
      scenario: SCENARIOS[MODE],
    },
    summary,
    rawMetrics: m,
  };

  const pct = (n) => (summary.ordersSubmitted > 0 ? `${((100 * n) / summary.ordersSubmitted).toFixed(2)}%` : 'n/a');
  const text = [
    '',
    `  scenario ${payload.label} (${MODE})`,
    `  submitted orders:   ${summary.ordersSubmitted}`,
    `  accepted:           ${summary.ordersAccepted} (${pct(summary.ordersAccepted)})`,
    `  refused by rules:   ${summary.ordersRejected} (${pct(summary.ordersRejected)})`,
    `  failed / limited:   ${summary.ordersFailed + summary.ordersRateLimited} (${pct(summary.ordersFailed + summary.ordersRateLimited)})`,
    `  trades executed:    ${summary.tradesExecuted}`,
    `  HTTP requests/s:    ${summary.requestsPerSec}   (dropped iterations: ${summary.droppedIterations})`,
    `  latency ms:         p50 ${summary.latencyMs.p50}  p95 ${summary.latencyMs.p95}  p99 ${summary.latencyMs.p99}  max ${summary.latencyMs.max}`,
    '',
  ].join('\n');

  const output = { stdout: text };
  if (__ENV.OUT_FILE) output[__ENV.OUT_FILE] = JSON.stringify(payload, null, 2);
  return output;
}
