// Read-endpoint response times at a steady request rate (RATE per second for DURATION).
import http from 'k6/http';
import exec from 'k6/execution';
import { SharedArray } from 'k6/data';

const FIXTURES = new SharedArray('fixtures', () => [JSON.parse(open('../fixtures.json'))])[0];
const BASE = __ENV.BASE_URL || 'http://localhost:4000/api/v1';
const NAMES = ['book', 'ticker', 'summary', 'instruments', 'my_open_orders', 'wallet'];

export const options = {
  scenarios: {
    reads: {
      executor: 'constant-arrival-rate',
      rate: Number(__ENV.RATE || 300),
      timeUnit: '1s',
      duration: __ENV.DURATION || '30s',
      preAllocatedVUs: 100,
      maxVUs: 1000,
    },
  },
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
  // Naming a sub-metric in a threshold is what makes k6 report it separately. These never fail.
  thresholds: Object.fromEntries(NAMES.map((name) => [`http_req_duration{name:${name}}`, ['max>=0']])),
};

export default function () {
  const n = exec.scenario.iterationInTest;
  const trader = FIXTURES.traders[n % FIXTURES.traders.length];
  const market = FIXTURES.instruments[n % FIXTURES.instruments.length];
  const auth = { headers: { Authorization: `Bearer ${trader.token}` } };
  const roll = (n * 2654435761) % 100; // a fixed pseudo-random mix, the same on every run

  if (roll < 35) http.get(`${BASE}/markets/${market.id}/book`, { tags: { name: 'book' } });
  else if (roll < 60) http.get(`${BASE}/markets/${market.id}/ticker`, { tags: { name: 'ticker' } });
  else if (roll < 75) http.get(`${BASE}/markets/summary`, { tags: { name: 'summary' } });
  else if (roll < 85) http.get(`${BASE}/instruments?limit=12`, { tags: { name: 'instruments' } });
  else if (roll < 95) http.get(`${BASE}/orders?view=open&limit=20`, { ...auth, tags: { name: 'my_open_orders' } });
  else http.get(`${BASE}/wallet`, { ...auth, tags: { name: 'wallet' } });
}

const stat = (metric, key) => (metric && metric.values && metric.values[key] !== undefined ? Math.round(metric.values[key] * 100) / 100 : null);

export function handleSummary(data) {
  const perEndpoint = {};
  for (const name of NAMES) {
    const metric = data.metrics[`http_req_duration{name:${name}}`];
    perEndpoint[name] = { avg: stat(metric, 'avg'), p50: stat(metric, 'med'), p95: stat(metric, 'p(95)'), p99: stat(metric, 'p(99)'), max: stat(metric, 'max') };
  }
  const payload = {
    kind: 'reads',
    label: __ENV.LABEL || 'reads',
    summary: {
      requests: data.metrics.http_reqs?.values?.count ?? 0,
      requestsPerSec: stat(data.metrics.http_reqs, 'rate'),
      failedRate: stat(data.metrics.http_req_failed, 'rate'),
      latencyMs: { p50: stat(data.metrics.http_req_duration, 'med'), p95: stat(data.metrics.http_req_duration, 'p(95)'), p99: stat(data.metrics.http_req_duration, 'p(99)') },
      perEndpoint,
    },
  };
  const output = { stdout: `\n  ${JSON.stringify(payload.summary, null, 2)}\n` };
  if (__ENV.OUT_FILE) output[__ENV.OUT_FILE] = JSON.stringify(payload, null, 2);
  return output;
}
