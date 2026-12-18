import { median } from './stats.js';

const fmt = (value, digits = 1) =>
  value === null || value === undefined || Number.isNaN(value)
    ? '\u2014'
    : Number(value).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: digits });

const table = (headers, rows) =>
  [`| ${headers.join(' | ')} |`, `| ${headers.map(() => '---').join(' | ')} |`, ...rows.map((row) => `| ${row.join(' | ')} |`)].join('\n');

const notMeasured = (command) => `_Not measured yet. Run \`${command}\`._`;
const sum = (values) => values.reduce((total, value) => total + value, 0);
const med = (runs, pick) => median(runs.map(pick).filter((value) => value !== null && value !== undefined));
const nameOf = (label) => String(label).replace(/-r\d+$/, '');
const cohortOf = (result) => {
  const hardware = result.environment?.hardware;
  return hardware ? `${String(hardware.cpuModel).replace(/\((R|TM)\)/g, '').replace(/\s+/g, ' ').trim()}, ${hardware.platform}` : 'unknown machine';
};
const triple = (a, b, c) => `${fmt(a, 1)} / ${fmt(b, 1)} / ${fmt(c, 1)}`;

/** Runs of the same scenario on the same machine, grouped. */
function groupsOf(results, mode) {
  const groups = new Map();
  for (const result of results.filter((r) => r.config?.mode === mode)) {
    const key = `${cohortOf(result)}|${nameOf(result.label)}`;
    if (!groups.has(key)) groups.set(key, { cohort: cohortOf(result), name: nameOf(result.label), runs: [] });
    groups.get(key).runs.push(result);
  }
  return [...groups.values()];
}

const invariantsOf = (runs) => (runs.every((run) => run.results.invariants?.ok) ? 'healthy' : '**PROBLEMS FOUND**');

function raceTable(results) {
  const rows = groupsOf(results, 'race').map(({ cohort, name, runs }) => {
    const races = runs.map((run) => run.results.race);
    return [
      name, cohort, fmt(runs[0].config.buyers, 0), fmt(runs.length, 0),
      `${fmt(sum(races.map((r) => r.exactlyOneWinner)), 0)} of ${fmt(sum(races.map((r) => r.rounds)), 0)}`,
      fmt(sum(races.map((r) => sum(Object.values(r.unexpected)))), 0),
      `${fmt(med(runs, (r) => r.results.race.roundMs.p50))} / ${fmt(med(runs, (r) => r.results.race.roundMs.p95))}`,
      `${fmt(med(runs, (r) => r.results.race.loserMs.p50))} / ${fmt(med(runs, (r) => r.results.race.loserMs.p95))}`,
      invariantsOf(runs),
    ];
  });
  if (rows.length === 0) return null;
  return [
    '**Race: many buyers, one auction.** Every buyer sends their purchase at the same moment.',
    '',
    table(['Scenario', 'Machine', 'Buyers per round', 'Runs', 'Rounds with exactly one winner', 'Unexpected responses', 'Round time p50 / p95 (ms)', 'Losing buyer p50 / p95 (ms)', 'Exchange invariants'], rows),
  ].join('\n');
}

function throughputTable(results) {
  const rows = groupsOf(results, 'throughput').map(({ cohort, name, runs }) => {
    const traced = runs.every((run) => run.results.trace);
    const failed = sum(runs.map((run) => sum(Object.values(run.results.failures))));
    return [
      name, cohort, fmt(runs[0].config.concurrency, 0), fmt(runs.length, 0),
      fmt(med(runs, (r) => r.results.auctionsCompleted), 0),
      fmt(med(runs, (r) => r.results.auctionsPerSec)),
      triple(med(runs, (r) => r.results.createMs.p50), med(runs, (r) => r.results.createMs.p95), med(runs, (r) => r.results.createMs.p99)),
      triple(med(runs, (r) => r.results.acceptMs.p50), med(runs, (r) => r.results.acceptMs.p95), med(runs, (r) => r.results.acceptMs.p99)),
      fmt(failed, 0),
      traced ? fmt(med(runs, (r) => r.results.trace.commandsPerSale)) : '\u2014',
      traced ? fmt(sum(runs.map((r) => r.results.trace.writeConflicts)), 0) : '\u2014',
      invariantsOf(runs),
    ];
  });
  if (rows.length === 0) return null;
  return [
    '**Sales: start an auction, then a different trader buys it.** A "sale" is both requests.',
    '',
    table(
      ['Scenario', 'Machine', 'Sales in progress at once', 'Runs', 'Sales completed', 'Sales/s (median)', 'Create p50 / p95 / p99 (ms)', 'Buy p50 / p95 / p99 (ms)', 'Failed requests', 'MongoDB commands per sale (traced only)', 'Write conflicts (traced only)', 'Exchange invariants'],
      rows
    ),
  ].join('\n');
}

function expiryTable(results) {
  const rows = groupsOf(results, 'expiry').map(({ cohort, name, runs }) => {
    const lags = runs.map((run) => run.results.expiry);
    return [
      name, cohort, fmt(runs[0].config.auctions, 0), fmt(runs.length, 0),
      `${fmt(sum(lags.map((l) => l.expired)), 0)} of ${fmt(sum(lags.map((l) => l.total)), 0)}`,
      fmt(med(runs, (r) => r.results.expiry.dueSpreadSeconds)),
      fmt(med(runs, (r) => r.results.expiry.drainSeconds)),
      `${fmt(med(runs, (r) => r.results.expiry.lagMs.p50 / 1000), 2)} / ${fmt(med(runs, (r) => r.results.expiry.lagMs.p95 / 1000), 2)} / ${fmt(med(runs, (r) => r.results.expiry.lagMs.max / 1000), 2)}`,
      invariantsOf(runs),
    ];
  });
  if (rows.length === 0) return null;
  return [
    '**Expiry: many auctions end at about the same moment.** The API server\'s own sweeper (it runs every second and closes up to 100 per sweep) does the closing.',
    '',
    table(['Scenario', 'Machine', 'Auctions', 'Runs', 'Closed by the server', 'Spread of end times (s)', 'First end until last closed (s)', 'Closing delay p50 / p95 / max (s)', 'Exchange invariants'], rows),
  ].join('\n');
}

export function renderAuctions(results) {
  const auctions = results.filter((result) => result.kind === 'auctions');
  if (auctions.length === 0) return notMeasured('benchmarks/run-auction-scenarios.sh');
  return [
    'End to end through HTTP, authentication, MongoDB transactions and the ledger. Each scenario ran on a fresh database and a fresh API process; values are medians over the runs shown. The load generator, the API and MongoDB shared one machine.',
    '',
    [raceTable(auctions), throughputTable(auctions), expiryTable(auctions)].filter(Boolean).join('\n\n'),
    '',
    '_Rounds with exactly one winner is the correctness result: every other number is performance. Failed requests are anything other than a success or the expected "already sold" answer. "Traced" runs record MongoDB command counts and add a little overhead, so use them for proportions, not speed._',
  ].join('\n');
}

/** Replaces what is between <!-- BENCH:NAME:START --> and <!-- BENCH:NAME:END -->. */
export function replaceBetween(text, name, content) {
  const start = `<!-- BENCH:${name}:START -->`;
  const end = `<!-- BENCH:${name}:END -->`;
  const from = text.indexOf(start);
  const to = text.indexOf(end);
  if (from === -1 || to === -1 || to < from) throw new Error(`Markers for ${name} were not found in PERFORMANCE.md. Add the marker block first (see docs/benchmarking.md).`);
  return `${text.slice(0, from + start.length)}\n${content.trim()}\n${text.slice(to)}`;
}