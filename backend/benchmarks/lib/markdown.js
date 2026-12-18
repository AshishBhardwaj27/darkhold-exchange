import { median } from './stats.js';

export const fmt = (value, digits = 1) =>
  value === null || value === undefined || Number.isNaN(value)
    ? '—'
    : Number(value).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: digits });

const table = (headers, rows) =>
  [`| ${headers.join(' | ')} |`, `| ${headers.map(() => '---').join(' | ')} |`, ...rows.map((row) => `| ${row.join(' | ')} |`)].join('\n');

export const notMeasured = (command) => `_Not measured yet. Run \`${command}\`._`;

/** Replaces what is between <!-- BENCH:NAME:START --> and <!-- BENCH:NAME:END -->. */
export function replaceBetweenMarkers(text, name, content) {
  const start = `<!-- BENCH:${name}:START -->`;
  const end = `<!-- BENCH:${name}:END -->`;
  const from = text.indexOf(start);
  const to = text.indexOf(end);
  if (from === -1 || to === -1 || to < from) throw new Error(`Markers for ${name} were not found in PERFORMANCE.md`);
  return `${text.slice(0, from + start.length)}\n${content.trim()}\n${text.slice(to)}`;
}

// ---------- environment ----------

export function renderEnvironment(environment, server) {
  if (!environment) return notMeasured('npm run bench:engine');
  const { hardware, software, git } = environment;
  const lines = [
    `- **Machine:** ${hardware.cpuModel}, ${hardware.logicalCores} logical cores, ${fmt(hardware.totalMemoryGB)} GB RAM`,
    `- **OS:** ${hardware.platform} ${hardware.osRelease} (${hardware.arch})`,
    `- **Node.js:** ${software.node}`,
    `- **MongoDB:** ${server?.mongoVersion ? `${server.mongoVersion} (single-node replica set, in Docker)` : 'not recorded in these results'}`,
    '- **Redis:** not used in Phase 1',
    `- **Code version:** ${git ? `${git.commit}${git.uncommittedChanges ? ' (with uncommitted changes)' : ''}` : 'unknown'}`,
    `- **Measured:** ${environment.capturedAt}`,
  ];
  if (server?.config) {
    lines.push(
      `- **API settings during load tests:** NODE_ENV=${server.config.nodeEnv}, log level ${server.config.logLevel}, ` +
        `queue limit ${fmt(server.config.orderQueueMaxDepth, 0)} orders per market, rate limit ${fmt(server.config.rateLimitMax, 0)} requests per minute`
    );
  }
  return lines.join('\n');
}

// ---------- engine ----------

export function renderEngine(result) {
  if (!result) return notMeasured('npm run bench:engine');
  const rows = result.results.map((r) => [
    r.impl === 'array' ? 'sorted array' : 'heap',
    fmt(r.size, 0),
    fmt(r.priceLevels, 0),
    fmt(r.throughput.submittedOrdersPerSec.median, 0),
    `${fmt(r.throughput.submittedOrdersPerSec.min, 0)} – ${fmt(r.throughput.submittedOrdersPerSec.max, 0)}`,
    fmt(r.throughput.tradesPerSec.median, 0),
    fmt(r.latencyUs.p50, 2),
    fmt(r.latencyUs.p95, 2),
    fmt(r.latencyUs.p99, 2),
    fmt(r.throughput.submittedOrdersPerSec.cvPercent, 1),
  ]);

  const comparisons = [];
  for (const r of result.results.filter((x) => x.impl === 'array')) {
    const other = result.results.find((x) => x.impl === 'heap' && x.size === r.size && x.priceLevels === r.priceLevels);
    if (other) {
      const ratio = r.throughput.submittedOrdersPerSec.median / other.throughput.submittedOrdersPerSec.median;
      comparisons.push([fmt(r.size, 0), fmt(r.priceLevels, 0), `${fmt(ratio, 2)}×`, ratio >= 1 ? 'sorted array' : 'heap']);
    }
  }

  return [
    `Matching engine only (no HTTP, no database). ${fmt(result.config.runs, 0)} measured runs after ${fmt(result.config.warmups, 0)} warm-ups, seed ${result.config.seed}. ` +
      `Reading the clock costs about ${fmt(result.timerOverheadUs, 3)} µs per call and is included in the latency figures.`,
    '',
    table(
      ['Price index', 'Operations', 'Price levels / side', 'Submitted orders/s (median)', 'Range (min – max)', 'Trades/s', 'p50 µs', 'p95 µs', 'p99 µs', 'Spread (CV %)'],
      rows
    ),
    '',
    comparisons.length > 0
      ? `**Sorted array vs heap** (throughput ratio, same workload, identical results verified):\n\n${table(['Operations', 'Price levels / side', 'Array ÷ heap', 'Faster'], comparisons)}`
      : '',
    '',
    '_"Submitted orders/s" counts orders handed to the engine. "Trades/s" counts the trades those orders produced. They are different numbers._',
  ].join('\n');
}

// ---------- HTTP ----------

function runMonitor(run, monitors) {
  const stamp = (file) => /^(\d{8}-\d{6})/.exec(file ?? '')?.[1];
  const exact = monitors.find((monitor) => monitor.label === run.label && stamp(monitor.file) && stamp(monitor.file) === stamp(run.file));
  if (exact) return exact;
  const candidates = monitors.filter((monitor) => monitor.label === run.label);
  return candidates.length === 1 ? candidates[0] : null;
}

function machineLabel(monitor) {
  const hardware = monitor?.environment?.hardware;
  if (!hardware) return '';
  const os = hardware.platform === 'win32' ? 'Windows' : hardware.platform === 'darwin' ? 'macOS' : hardware.platform;
  const cpu = hardware.cpuModel?.includes('i7-1355U') ? 'Intel i7-1355U' : hardware.cpuModel?.replace('Apple ', '');
  return ` (${os}${cpu ? ` / ${cpu}` : ''})`;
}

/** Groups repeated scenario runs, keeping measurements from different machine cohorts separate. */
export function groupHttpRuns(httpResults, monitorResults = []) {
  const groups = new Map();
  for (const result of httpResults) {
    const baseName = String(result.label).replace(/-r\d+$/, '');
    const name = `${baseName}${machineLabel(runMonitor(result, monitorResults))}`;
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(result);
  }
  return groups;
}

const pctOf = (part, whole) => (whole > 0 ? (100 * part) / whole : null);

function parseDurationSeconds(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'string') return null;
  const match = /^(\d+(?:\.\d+)?)s$/i.exec(value.trim());
  return match ? Number(match[1]) : null;
}

function interruptedOf(run) {
  const explicit = run.summary?.interruptedIterations ?? run.rawMetrics?.interrupted_iterations?.values?.count;
  if (explicit !== undefined && explicit !== null) return explicit;

  const scenario = run.config?.scenario;
  const targetSec = parseDurationSeconds(scenario?.duration);
  const scheduled =
    scenario?.executor === 'constant-arrival-rate' && targetSec && scenario.rate
      ? Math.round(scenario.rate * targetSec)
      : null;
  if (scheduled !== null && (run.summary?.durationSec ?? 0) >= targetSec + 25) {
    return Math.max(0, scheduled - (run.summary?.iterations ?? 0) - (run.summary?.droppedIterations ?? 0));
  }
  return 0;
}

export function renderHttp(httpResults, monitorResults = []) {
  if (httpResults.length === 0) return notMeasured('benchmarks/run-scenarios.ps1');
  const rows = [];

  for (const [name, runs] of groupHttpRuns(httpResults, monitorResults)) {
    const med = (pick) => median(runs.map(pick).filter((v) => v !== null && v !== undefined));
    const sums = runs.map((r) => r.summary);
    const mons = runs.map((r) => runMonitor(r, monitorResults)).filter(Boolean);
    const scenario = runs[0].config.scenario;
    const target = scenario.executor === 'constant-arrival-rate' ? `${fmt(scenario.rate, 0)}/s` : scenario.executor === 'constant-vus' ? `${fmt(scenario.vus, 0)} users` : `${fmt(scenario.iterations, 0)} orders, ${fmt(scenario.vus, 0)} users`;
    rows.push([
      name,
      target,
      fmt(runs.length, 0),
      fmt(median(sums.map((s) => s.ordersSubmitted)), 0),
      fmt(median(sums.map((s) => s.requestsPerSec)), 1),
      `${fmt(median(sums.map((s) => pctOf(s.ordersAccepted, s.ordersSubmitted))), 1)}%`,
      `${fmt(median(sums.map((s) => pctOf(s.ordersRejected, s.ordersSubmitted))), 1)}%`,
      `${fmt(median(sums.map((s) => pctOf(s.ordersFailed + s.ordersRateLimited, s.ordersSubmitted))), 2)}%`,
      fmt(median(sums.map((s) => s.tradesExecuted)), 0),
      fmt(med((r) => r.summary.latencyMs.p50), 1),
      fmt(med((r) => r.summary.latencyMs.p95), 1),
      fmt(med((r) => r.summary.latencyMs.p99), 1),
      fmt(median(sums.map((s) => s.droppedIterations)), 0),
      fmt(median(runs.map(interruptedOf)), 0),
      mons.length > 0 ? `${fmt(median(mons.map((m) => m.summary.cpuPercent?.mean ?? null).filter((v) => v !== null)), 0)} / ${fmt(Math.max(...mons.map((m) => m.summary.cpuPercent?.max ?? 0)), 0)}` : '—',
      mons.length > 0 ? fmt(Math.max(...mons.map((m) => m.summary.rssMB?.max ?? 0)), 0) : '—',
    ]);
  }

  return [
    'End to end through HTTP, authentication, validation, MongoDB transactions and the matching engine. Each scenario ran on a fresh database and a fresh API process, after a discarded warm-up; values are medians over the runs shown.',
    '',
    table(
      ['Scenario', 'Load', 'Runs', 'Orders submitted', 'HTTP requests/s', 'Accepted (of completed)', 'Refused by rules (of completed)', 'Failed (of completed)', 'Trades executed', 'p50 ms', 'p95 ms', 'p99 ms', 'Dropped iterations', 'Interrupted iterations', 'API CPU % (mean / max)', 'API RSS max MB'],
      rows
    ),
    '',
    '_Accepted (of completed) = HTTP 201 divided by recorded completed submissions (`ordersSubmitted`), excluding dropped or interrupted iterations. Refused by rules = HTTP 422 (for example not enough funds or tickets in a random workload): the exchange working correctly. Failed = 5xx, 429, 503 or timeouts. "Dropped iterations" are requests k6 could not start because the target rate was not being met. When k6 did not emit an `interrupted_iterations` metric, interrupted arrival-rate iterations after `gracefulStop` are derived as `scheduled (rate × duration) − completed − dropped`._',
  ].join('\n');
}

// ---------- Read endpoints ----------

export function renderReads(result, monitorResults = []) {
  if (!result) return notMeasured('$env:RUNNER="k6 run benchmarks/k6/reads.js"; .\\benchmarks\\scenario.ps1 reads-300');
  const s = result.summary;
  const mon = monitorResults.find((m) => m.label === result.label) ?? null;
  const recordedTarget = result.config?.rate ?? result.config?.scenario?.rate ?? null;
  const targetText = recordedTarget !== null ? `${fmt(recordedTarget, 0)} req/s` : `not recorded in JSON (run label: ${result.label})`;
  const failedPct = s.failedRate !== null && s.failedRate !== undefined ? `${fmt(s.failedRate * 100, 2)}%` : '—';

  const summaryRows = [[
    result.label,
    targetText,
    fmt(s.requests, 0),
    fmt(s.requestsPerSec, 2),
    failedPct,
    fmt(s.latencyMs?.p50, 2),
    fmt(s.latencyMs?.p95, 2),
    fmt(s.latencyMs?.p99, 2),
    mon ? `${fmt(mon.summary.cpuPercent?.mean, 1)} / ${fmt(mon.summary.cpuPercent?.max, 1)}` : '—',
    mon ? fmt(mon.summary.rssMB?.max, 1) : '—',
  ]];

  const endpointRows = Object.entries(s.perEndpoint ?? {}).map(([name, m]) => [
    name,
    fmt(m.avg, 2),
    fmt(m.p50, 2),
    fmt(m.p95, 2),
    fmt(m.p99, 2),
    fmt(m.max, 2),
  ]);

  return [
    'Public and authenticated read-endpoint mix under `constant-arrival-rate` load (35% book, 25% ticker, 15% summary, 10% instruments, 10% open orders, 5% wallet).',
    '',
    table(
      ['Run', 'Target rate', 'Requests completed', 'Achieved req/s', 'Failed rate', 'p50 ms', 'p95 ms', 'p99 ms', 'API CPU % (mean / max)', 'API RSS max MB'],
      summaryRows
    ),
    '',
    table(['Endpoint', 'Avg ms', 'p50 ms', 'p95 ms', 'p99 ms', 'Max ms'], endpointRows),
  ].join('\n');
}

// ---------- WebSocket ----------

export function renderWs(result) {
  if (!result) return notMeasured('$env:RUNNER="node benchmarks/ws.bench.js"; .\\benchmarks\\scenario.ps1 ws-run');
  const r = result.results;
  return [
    `${fmt(result.config.connections, 0)} connections requested over ${fmt(result.config.workers, 0)} worker threads (${result.config.authenticated ? 'authenticated' : 'anonymous'}), ${fmt(r.publishing.ordersAccepted, 0)} orders accepted (target publishing rate: ${fmt(result.config.targetOrdersPerSec, 0)} orders/s, achieved: ${fmt(r.publishing.achievedOrdersPerSec, 1)} orders/s).`,
    '',
    table(
      ['Connected', 'Failed', 'Dropped', 'Connect p50 / p95 / p99 (ms)', 'Market join p50 / p95 / p99 (ms)', 'Delivery p50 / p95 / p99 (ms)', 'Messages delivered', 'Lost', 'Server memory per connection (KB)'],
      [[
        fmt(r.connections.connected, 0),
        `${fmt(r.connections.failedPercent, 2)}%`,
        fmt(r.connections.droppedDuringTest, 0),
        `${fmt(r.connectMs.p50, 1)} / ${fmt(r.connectMs.p95, 1)} / ${fmt(r.connectMs.p99, 1)}`,
        `${fmt(r.joinMs?.p50, 1)} / ${fmt(r.joinMs?.p95, 1)} / ${fmt(r.joinMs?.p99, 1)}`,
        `${fmt(r.delivery.latencyMs.p50, 1)} / ${fmt(r.delivery.latencyMs.p95, 1)} / ${fmt(r.delivery.latencyMs.p99, 1)}`,
        `${fmt(r.delivery.deliveredMessages, 0)} of ${fmt(r.delivery.expectedMessages, 0)}`,
        `${fmt(r.delivery.lossPercent, 3)}%`,
        fmt(r.serverMemoryPerConnectionKB, 1),
      ]]
    ),
    '',
    '_Delivery latency runs from sending the order request until a subscriber receives the resulting book update, so it includes HTTP handling, the database transaction, matching and the socket send. The load generator runs on the same machine as the server._',
  ].join('\n');
}

// ---------- database ----------

export function renderDb(result) {
  if (!result) return notMeasured('npm run bench:db');
  const v = result.dataVolume;
  const queries = result.queries.map((q) => [
    q.name,
    q.usesIndex ? 'yes' : 'no',
    q.collectionScan ? '**yes**' : 'no',
    q.inMemorySort ? '**yes**' : 'no',
    fmt(q.docsExamined, 0),
    fmt(q.returned, 0),
    fmt(q.timeMs.p50, 2),
    fmt(q.timeMs.p95, 2),
    fmt(q.timeMs.p99, 2),
  ]);
  const rebuild = result.rebuild.map((r) => [fmt(r.activeOrders, 0), fmt(r.rebuildMs.median, 1), `${fmt(r.rebuildMs.min, 1)} – ${fmt(r.rebuildMs.max, 1)}`]);
  return [
    `MongoDB ${result.mongoVersion}. Data in the database: ${fmt(v.orders, 0)} orders, ${fmt(v.trades, 0)} trades, ${fmt(v.ledgerEntries, 0)} ledger entries, ${fmt(v.assetUnits, 0)} tickets. ${fmt(result.config.iterations, 0)} timed runs per query after a warm-up.`,
    '',
    table(['Query', 'Uses an index', 'Collection scan', 'In-memory sort', 'Docs examined', 'Returned', 'p50 ms', 'p95 ms', 'p99 ms'], queries),
    '',
    '**Rebuilding one market\'s order book from the database** (what restart recovery does):',
    '',
    table(['Active orders in the market', 'Rebuild ms (median of 5)', 'Range (ms)'], rebuild),
  ].join('\n');
}

// ---------- where the time goes ----------

const pipelineFailureText = (result) => {
  const failures = Object.entries(result.mongo.failures ?? {});
  return failures.length ? ` Failed MongoDB commands: ${failures.map(([name, count]) => `${name} ×${count}`).join(', ')}.` : '';
};

export function renderPipeline(runs) {
  if (!runs || runs.length === 0) {
    return notMeasured('BENCH_TRACE=true RUNNER="node benchmarks/pipeline.bench.js" benchmarks/scenario.sh pipeline-1vu');
  }
  const blocks = runs.map((run) => {
    const r = run.results;
    const stageRows = Object.entries(r.stages).map(([name, s]) => [name, fmt(s.count, 0), fmt(s.mean, 2), fmt(s.p50, 2), fmt(s.p95, 2), fmt(s.p99, 2)]);
    const commandRows = Object.entries(r.mongo.byCommand).map(([name, c]) => [name, fmt(c.count / r.orders, 2), fmt(c.totalMs / r.orders, 2)]);
    return [
      `**${run.label}**: ${fmt(r.orders, 0)} orders, ${fmt(run.config.concurrency, 0)} at a time, ${fmt(r.ordersPerSec, 1)} orders/s. ` +
        `Client-side latency p50 ${fmt(r.clientMs.p50, 1)} ms, p95 ${fmt(r.clientMs.p95, 1)} ms. ` +
        `Server-side handler p50 ${fmt(r.serverHandlerMs?.p50, 1)} ms, p95 ${fmt(r.serverHandlerMs?.p95, 1)} ms. ` +
        `MongoDB commands per order: ${fmt(r.mongo.commandsPerOrder, 1)}; time spent in them per order: ${fmt(r.mongo.msPerOrder, 1)} ms (summed over commands).` + pipelineFailureText(r),
      '',
      table(['Stage (milliseconds)', 'Count', 'Mean', 'p50', 'p95', 'p99'], stageRows),
      '',
      table(['MongoDB command / collection', 'Per order', 'ms per order', 'Failed'], Object.entries(r.mongo.byCommand).map(([name, c]) => [name, fmt(c.count / r.orders, 2), fmt(c.totalMs / r.orders, 2), fmt(c.failed, 0)])),
    ].join('\n');
  });
  return [
    'Traced runs: stage timings and MongoDB command counts per order. Tracing adds a little overhead, so read these for proportions, not as throughput figures. Per-trade/per-order sub-stage counts can exceed the order count when orders create multiple trades or a transaction retries.',
    '',
    blocks.join('\n\n'),
  ].join('\n');
}

function newestPerLabel(results) {
  const byLabel = new Map();
  for (const result of results) byLabel.set(result.label, result);
  return [...byLabel.values()];
}
// ---------- everything ----------

const newest = (results, kind) => results.filter((r) => r.kind === kind).at(-1) ?? null;

export function buildSections(results) {
  const engine = newest(results, 'engine');
  const monitor = newest(results, 'monitor');
  const withEnvironment = results.filter((r) => r?.environment).sort((a, b) => Date.parse(a.environment.capturedAt) - Date.parse(b.environment.capturedAt)).at(-1);
  const db = newest(results, 'db');
  const server = monitor?.server ? { ...monitor.server, mongoVersion: monitor.server.mongoVersion ?? db?.mongoVersion } : db ? { mongoVersion: db.mongoVersion } : null;
  const monitors = results.filter((r) => r.kind === 'monitor');

  return {
    ENV: renderEnvironment(withEnvironment?.environment ?? null, server),
    ENGINE: renderEngine(engine),
    HTTP: renderHttp(results.filter((r) => r.kind === 'http'), monitors),
    READS: renderReads(newest(results, 'reads'), monitors),
    WS: renderWs(newest(results, 'ws')),
    DB: renderDb(db),
    PIPELINE: renderPipeline(newestPerLabel(results.filter((r) => r.kind === 'pipeline'))),
  };
}
