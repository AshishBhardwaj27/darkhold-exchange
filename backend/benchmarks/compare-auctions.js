// Before and after: compares the archived auction results with the current ones.
//   node benchmarks/compare-auctions.js [archive-folder-name]
import { readdirSync, readFileSync } from 'node:fs';
import { RESULTS_DIR, loadResults } from './lib/results.js';
import { median, round } from './lib/stats.js';

const archiveName = process.argv[2] ?? 'archive-before-lock-index';
const nameOf = (label) => String(label).replace(/-r\d+$/, '');
const cohortOf = (result) => `${result.environment?.hardware?.cpuModel ?? 'unknown'}, ${result.environment?.hardware?.platform ?? ''}`;

const before = readdirSync(`${RESULTS_DIR}${archiveName}/`)
  .filter((name) => name.endsWith('.json') && name.includes('-auctions-'))
  .map((name) => JSON.parse(readFileSync(`${RESULTS_DIR}${archiveName}/${name}`, 'utf8')))
  .filter((result) => result.kind === 'auctions');
const after = loadResults().filter((result) => result.kind === 'auctions');

if (before.length === 0 || after.length === 0) {
  console.error(`Need results in both places (found ${before.length} archived, ${after.length} current).`);
  process.exit(1);
}
if (cohortOf(before[0]) !== cohortOf(after[0])) console.warn(`!! Different machines: "${cohortOf(before[0])}" before, "${cohortOf(after[0])}" after. Do not compare these.\n`);

const METRICS = {
  race: [
    ['round time p50 (ms)', (r) => r.results.race.roundMs.p50],
    ['losing buyer p50 (ms)', (r) => r.results.race.loserMs.p50],
  ],
  throughput: [
    ['sales per second', (r) => r.results.auctionsPerSec],
    ['create p50 (ms)', (r) => r.results.createMs.p50],
    ['buy p50 (ms)', (r) => r.results.acceptMs.p50],
    ['buy p95 (ms)', (r) => r.results.acceptMs.p95],
    ['MongoDB commands per sale (traced)', (r) => r.results.trace?.commandsPerSale],
    ['MongoDB time per sale, ms (traced)', (r) => r.results.trace?.mongoMsPerSale],
    ['aborted transactions per sale (traced)', (r) => (r.results.trace ? (r.results.trace.byCommand?.abortTransaction?.count ?? 0) / r.results.auctionsCompleted : null)],
  ],
  expiry: [
    ['closing delay p50 (s)', (r) => r.results.expiry.lagMs.p50 / 1000],
    ['closing delay p95 (s)', (r) => r.results.expiry.lagMs.p95 / 1000],
    ['closing delay max (s)', (r) => r.results.expiry.lagMs.max / 1000],
  ],
};

const groupByScenario = (results) => {
  const groups = new Map();
  for (const result of results) {
    const key = nameOf(result.label);
    if (!groups.has(key)) groups.set(key, { mode: result.config.mode, runs: [] });
    groups.get(key).runs.push(result);
  }
  return groups;
};
const medianOf = (runs, pick) => median(runs.map(pick).filter((value) => value !== null && value !== undefined && !Number.isNaN(value)));
const change = (b, a) => (b === null || a === null || b === 0 ? '' : `${a >= b ? '+' : ''}${Math.round(((a - b) / b) * 100)}%`);

const rows = [];
const beforeGroups = groupByScenario(before);
for (const [scenario, group] of groupByScenario(after)) {
  const old = beforeGroups.get(scenario);
  if (!old) continue;
  for (const [metric, pick] of METRICS[group.mode] ?? []) {
    const b = medianOf(old.runs, pick);
    const a = medianOf(group.runs, pick);
    if (b === null && a === null) continue;
    rows.push({ scenario, metric, before: round(b, 2), after: round(a, 2), change: change(b, a) });
  }
}
console.table(rows);

// Orders: the oldest and newest result file with the same label (for example pipeline-20vu).
// Orders: the newest result before the fix against the newest result overall, per label.
const fixTime = Math.min(...after.map((result) => Date.parse(result.environment.capturedAt)));
const byLabel = new Map();
for (const result of loadResults().filter((r) => r.kind === 'pipeline')) {
  if (!byLabel.has(result.label)) byLabel.set(result.label, []);
  byLabel.get(result.label).push(result);
}
const orderRows = [];
for (const [label, runs] of byLabel) {
  const old = runs.filter((r) => Date.parse(r.environment.capturedAt) < fixTime).pop();
  const latest = runs[runs.length - 1];
  if (!old || old === latest) continue; // nothing to compare (for example 1 VU was not re-run)
  const metrics = [
    ['orders per second', (r) => r.results.ordersPerSec],
    ['client p50 (ms)', (r) => r.results.clientMs.p50],
    ['client p95 (ms)', (r) => r.results.clientMs.p95],
    ['MongoDB commands per order', (r) => r.results.mongo.commandsPerOrder],
    ['MongoDB time per order (ms)', (r) => r.results.mongo.msPerOrder],
    ['write conflicts', (r) => (r.results.mongo.failures ? (r.results.mongo.failures.WriteConflict ?? 0) : null)], // null: that run did not record error codes
  ];
  for (const [metric, pick] of metrics) {
    orderRows.push({ run: label, metric, before: round(pick(old), 2), after: round(pick(latest), 2), change: change(pick(old), pick(latest)) });
  }
}
if (orderRows.length > 0) {
  console.log('\nOrders (oldest vs newest result with the same label):');
  console.table(orderRows);
}