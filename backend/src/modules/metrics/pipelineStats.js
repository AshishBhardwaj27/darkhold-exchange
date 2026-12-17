import { performance } from 'node:perf_hooks';
import { env } from '../../config/env.js';

const MAX_SAMPLES = 100_000; // memory bound. This only runs during traced benchmarks.
const IGNORED_COMMANDS = new Set(['hello', 'isMaster', 'ismaster', 'ping', 'buildInfo', 'endSessions', 'saslStart', 'saslContinue']);

const round = (value) => Math.round(value * 1000) / 1000;

function percentile(sorted, p) {
  return sorted[Math.min(sorted.length, Math.max(1, Math.ceil((p / 100) * sorted.length))) - 1];
}

function summarize(samples) {
  const sorted = Float64Array.from(samples).sort();
  const n = sorted.length;
  if (n === 0) return { count: 0, mean: null, p50: null, p95: null, p99: null, max: null };
  const sum = sorted.reduce((total, value) => total + value, 0);
  return { count: n, mean: round(sum / n), p50: round(percentile(sorted, 50)), p95: round(percentile(sorted, 95)), p99: round(percentile(sorted, 99)), max: round(sorted[n - 1]) };
}

/**
 * Collects per-stage timings, per-route handler times and MongoDB command counts for the "where does the time go"
 * benchmark. With enabled=false every method does nothing (and returns the work's result), so production code can
 * call it freely.
 */
export function createPipelineStats({ enabled }) {
  let stages = new Map(); // stage name -> [ms]
  let http = new Map(); // "METHOD /route" -> [ms]
  let commands = new Map(); // command name -> { count, failed, totalMs }

  const push = (map, name, ms) => {
    let samples = map.get(name);
    if (samples === undefined) {
      samples = [];
      map.set(name, samples);
    }
    if (samples.length < MAX_SAMPLES) samples.push(ms);
  };

  function record(name, ms) {
    if (enabled) push(stages, name, ms);
  }

  async function time(name, work) {
    if (!enabled) return work();
    const start = performance.now();
    try {
      return await work();
    } finally {
      push(stages, name, performance.now() - start);
    }
  }

  function timeSync(name, work) {
    if (!enabled) return work();
    const start = performance.now();
    try {
      return work();
    } finally {
      push(stages, name, performance.now() - start);
    }
  }

  function httpTimer() {
    return (req, res, next) => {
      const start = performance.now();
      res.on('finish', () => {
        const route = req.originalUrl?.split('?')[0] ?? `${req.baseUrl}${req.route?.path ?? ' (unmatched)'}`;
        push(http, `${req.method} ${route}`, performance.now() - start);
      });
      next();
    };
  }

  function installCommandMonitor(client) {
    if (!enabled) return;
    const count = (event, failed) => {
      if (IGNORED_COMMANDS.has(event.commandName)) return;
      const entry = commands.get(event.commandName) ?? { count: 0, failed: 0, totalMs: 0 };
      entry.count += 1;
      entry.totalMs += event.duration;
      if (failed) entry.failed += 1;
      commands.set(event.commandName, entry);
    };
    client.on('commandSucceeded', (event) => count(event, false));
    client.on('commandFailed', (event) => count(event, true));
  }

  const summarizeMap = (map) => Object.fromEntries([...map.keys()].sort().map((name) => [name, summarize(map.get(name))]));

  function snapshot() {
    let total = 0;
    let totalMs = 0;
    for (const entry of commands.values()) {
      total += entry.count;
      totalMs += entry.totalMs;
    }
    const byCommand = Object.fromEntries(
      [...commands].sort((a, b) => b[1].count - a[1].count).map(([name, c]) => [name, { count: c.count, failed: c.failed, totalMs: round(c.totalMs) }])
    );
    return { enabled, stages: summarizeMap(stages), http: summarizeMap(http), mongo: { commands: total, totalMs: round(totalMs), byCommand } };
  }

  function reset() {
    stages = new Map();
    http = new Map();
    commands = new Map();
  }

  return { enabled, record, time, timeSync, httpTimer, installCommandMonitor, snapshot, reset };
}

export const pipelineStats = createPipelineStats({ enabled: env.BENCH_TRACE });
