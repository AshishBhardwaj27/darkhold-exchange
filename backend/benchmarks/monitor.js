// Polls the API's /internal/metrics while a test runs. Stop it with Ctrl+C, SIGINT/SIGTERM, or --stop-file to write the results.
//   npm run bench:monitor -- --out benchmarks/results/x-monitor-label.json --label label
import { parseArgs } from 'node:util';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { captureEnvironment } from './lib/environment.js';
import { summarize, round } from './lib/stats.js';

const { values: args } = parseArgs({
  options: {
    url: { type: 'string', default: 'http://localhost:4000/internal/metrics' },
    out: { type: 'string' },
    label: { type: 'string', default: 'monitor' },
    interval: { type: 'string', default: '250' },
    stopFile: { type: 'string', default: '' },
    'stop-file': { type: 'string', default: '' },
  },
});
if (!args.out) {
  console.error('--out <file> is required');
  process.exit(1);
}
const stopFile = args['stop-file'] || args.stopFile;

const samples = [];
let previous = null;
let server = null;
let busy = false;
let finishing = false;

async function sample() {
  if (busy) return;
  busy = true;
  try {
    const response = await fetch(args.url);
    if (!response.ok) return;
    const m = await response.json();
    server ??= m.server;
    if (previous) {
      const wallMs = m.sampledAt - previous.sampledAt;
      const cpuMs = (m.cpu.userMicros + m.cpu.systemMicros - previous.cpu.userMicros - previous.cpu.systemMicros) / 1000;
      const active = m.eventLoop.activeMs - previous.eventLoop.activeMs;
      const idle = m.eventLoop.idleMs - previous.eventLoop.idleMs;
      samples.push({
        t: m.sampledAt,
        cpuPercent: wallMs > 0 ? (cpuMs / wallMs) * 100 : null, // % of one core; can exceed 100 (GC and I/O threads)
        eventLoopUtilization: active + idle > 0 ? (active / (active + idle)) * 100 : null,
        eventLoopDelayP99Ms: m.eventLoop.delayMs.p99,
        eventLoopDelayMaxMs: m.eventLoop.delayMs.max,
        rssMB: m.memory.rssMB,
        heapUsedMB: m.memory.heapUsedMB,
      });
    }
    previous = m;
  } catch {
    /* the API may be starting or stopping: skip this sample */
  } finally {
    busy = false;
  }
}

const timer = setInterval(sample, Number(args.interval));
const stopTimer = stopFile
  ? setInterval(() => {
      if (existsSync(stopFile)) finish();
    }, 100)
  : null;
stopTimer?.unref();

function stats(key) {
  const column = samples.map((s) => s[key]).filter((v) => v !== null && Number.isFinite(v));
  if (column.length === 0) return null;
  const s = summarize(column);
  return { mean: round(s.mean, 2), p95: round(s.p95, 2), max: round(s.max, 2) };
}

async function finish() {
  if (finishing) return;
  finishing = true;
  clearInterval(timer);
  if (stopTimer) clearInterval(stopTimer);
  await sample();
  const summary = {
    samples: samples.length,
    cpuPercent: stats('cpuPercent'),
    eventLoopUtilization: stats('eventLoopUtilization'),
    eventLoopDelayP99Ms: stats('eventLoopDelayP99Ms'),
    rssMB: stats('rssMB'),
    heapUsedMB: stats('heapUsedMB'),
  };
  mkdirSync(path.dirname(args.out), { recursive: true });
  writeFileSync(args.out, `${JSON.stringify({ kind: 'monitor', label: args.label, environment: captureEnvironment(), server, summary, samples }, null, 2)}\n`);
  console.log(`monitor: ${samples.length} samples written to ${args.out}`);
  process.exit(0);
}
process.on('SIGINT', finish);
process.on('SIGTERM', finish);
process.on('SIGBREAK', finish);
