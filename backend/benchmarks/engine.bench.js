import { parseArgs } from 'node:util';
import { writeFileSync } from 'node:fs';
import { runEngineBenchmark } from './lib/engineRunner.js';
import { captureEnvironment } from './lib/environment.js';
import { saveResult, toCsv } from './lib/results.js';

const { values } = parseArgs({
  options: {
    sizes: { type: 'string', default: '100,1000,10000,100000' }, // operations per workload (scenarios 1-3, plus one larger)
    levels: { type: 'string', default: '50,5000' }, // price levels per side: a narrow and a wide book
    impls: { type: 'string', default: 'array,heap' },
    runs: { type: 'string', default: '7' },
    warmups: { type: 'string', default: '3' },
    seed: { type: 'string', default: '1' },
    label: { type: 'string', default: '' },
  },
});
const list = (text) => text.split(',').map((item) => item.trim()).filter(Boolean);
const numbers = (text) => list(text).map(Number);

if (!globalThis.gc) console.warn('Tip: run with --expose-gc (npm run bench:engine does) for steadier results and memory figures.\n');

const config = {
  sizes: numbers(values.sizes),
  priceLevels: numbers(values.levels),
  impls: list(values.impls),
  runs: Number(values.runs),
  warmups: Number(values.warmups),
  seed: Number(values.seed),
};
console.log('Engine benchmark', config, '\n');

const { timerOverheadUs, results } = runEngineBenchmark({ ...config, log: console.log });

console.log(`\nClock read overhead is about ${timerOverheadUs} µs per timer call (it is included in the latency figures).\n`);
console.table(
  results.map((r) => ({
    impl: r.impl,
    ops: r.size,
    levels: r.priceLevels,
    'orders/s (median)': Math.round(r.throughput.submittedOrdersPerSec.median),
    'cv %': r.throughput.submittedOrdersPerSec.cvPercent,
    'trades/s': Math.round(r.throughput.tradesPerSec.median),
    'p50 µs': r.latencyUs.p50,
    'p95 µs': r.latencyUs.p95,
    'p99 µs': r.latencyUs.p99,
  }))
);

const environment = captureEnvironment();
const saved = saveResult('engine', { label: values.label, environment, config, timerOverheadUs, results }, values.label);
const csvRows = results.map((r) => ({
  impl: r.impl,
  operations: r.size,
  priceLevels: r.priceLevels,
  workloadHash: r.workloadHash,
  submittedOrdersPerSecMedian: r.throughput.submittedOrdersPerSec.median,
  submittedOrdersPerSecMin: r.throughput.submittedOrdersPerSec.min,
  submittedOrdersPerSecMax: r.throughput.submittedOrdersPerSec.max,
  tradesPerSecMedian: r.throughput.tradesPerSec.median,
  p50Us: r.latencyUs.p50,
  p95Us: r.latencyUs.p95,
  p99Us: r.latencyUs.p99,
}));
writeFileSync(saved.file.replace(/\.json$/, '.csv'), `${toCsv(csvRows)}\n`);
console.log(`\nSaved ${saved.file}\nNow run:  npm run bench:report`);
