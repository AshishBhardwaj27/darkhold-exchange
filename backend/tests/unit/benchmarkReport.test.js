import { describe, it, expect } from 'vitest';
import { replaceBetweenMarkers, renderEngine, renderHttp, renderReads, renderWs, groupHttpRuns, buildSections } from '../../benchmarks/lib/markdown.js';

const engineResult = {
  kind: 'engine',
  config: { runs: 7, warmups: 3, seed: 1 },
  timerOverheadUs: 0.04,
  results: [
    { impl: 'array', size: 1000, priceLevels: 50, throughput: { submittedOrdersPerSec: { median: 200000, min: 190000, max: 210000, cvPercent: 2.5 }, tradesPerSec: { median: 80000 } }, latencyUs: { p50: 1.1, p95: 3.2, p99: 9.9 } },
    { impl: 'heap', size: 1000, priceLevels: 50, throughput: { submittedOrdersPerSec: { median: 100000, min: 90000, max: 110000, cvPercent: 3 }, tradesPerSec: { median: 40000 } }, latencyUs: { p50: 2.2, p95: 6.4, p99: 19.8 } },
  ],
};

const httpRun = (label, over = {}) => ({
  kind: 'http',
  label,
  config: { scenario: { executor: 'constant-arrival-rate', rate: 1000 } },
  summary: {
    ordersSubmitted: 1000, requestsPerSec: 500, ordersAccepted: 900, ordersRejected: 90, ordersFailed: 10, ordersRateLimited: 0,
    tradesExecuted: 300, droppedIterations: 0, latencyMs: { p50: 10, p95: 30, p99: 60 }, ...over,
  },
});

describe('PERFORMANCE.md generation', () => {
  it('replaces only what is between the markers, and can be repeated without touching manual prose', () => {
    const text = 'intro\n<!-- BENCH:ENGINE:START -->\nold\n<!-- BENCH:ENGINE:END -->\n## Bottlenecks discovered\nKeep me.\n';
    const once = replaceBetweenMarkers(text, 'ENGINE', 'new content');
    expect(once).toBe('intro\n<!-- BENCH:ENGINE:START -->\nnew content\n<!-- BENCH:ENGINE:END -->\n## Bottlenecks discovered\nKeep me.\n');
    expect(replaceBetweenMarkers(once, 'ENGINE', 'new content')).toBe(once);
  });

  it('fails loudly when the markers are missing', () => {
    expect(() => replaceBetweenMarkers('no markers here', 'ENGINE', 'x')).toThrow('Markers for ENGINE');
  });

  it('with no results, every section says "not measured yet" and invents nothing', () => {
    const sections = buildSections([]);
    expect(Object.keys(sections)).toEqual(['ENV', 'ENGINE', 'HTTP', 'READS', 'WS', 'DB', 'PIPELINE']);
    for (const [name, content] of Object.entries(sections)) {
      expect(content, name).toContain('Not measured yet');
    }
  });

  it('shows measured engine values, and the comparison computed from them', () => {
    const text = renderEngine(engineResult);
    expect(text).toContain('200,000');
    expect(text).toContain('190,000 – 210,000');
    expect(text).toContain('2×'); // 200,000 / 100,000
    expect(text).toContain('sorted array');
  });

  it('groups repeated runs of a scenario, preserves decimal req/s, scopes acceptance to completed, and reports interrupted iterations', () => {
    const runs = [
      httpRun('s3-r1', { requestsPerSec: 400 }),
      httpRun('s3-r2', { requestsPerSec: 600 }),
      httpRun('s3-r3', { requestsPerSec: 500 }),
      httpRun('s4', { requestsPerSec: 25.3 }),
    ];
    const groups = groupHttpRuns(runs);
    expect([...groups.keys()]).toEqual(['s3', 's4']);
    expect(groups.get('s3')).toHaveLength(3);

    const text = renderHttp(runs);
    expect(text).toContain('Accepted (of completed)');
    expect(text).toContain('Interrupted iterations');
    expect(text).toContain('| s3 | 1,000/s | 3 | 1,000 | 500 |');
    expect(text).toContain('| s4 | 1,000/s | 1 | 1,000 | 25.3 |');
    expect(text).toContain('90%'); // accepted
    expect(text).toContain('1%'); // failed

    const saturated = {
      kind: 'http',
      label: 's5-r1',
      config: { scenario: { executor: 'constant-arrival-rate', rate: 1000, duration: '30s' } },
      summary: {
        durationSec: 60.1,
        iterations: 1249,
        ordersSubmitted: 1249,
        requestsPerSec: 20.8,
        ordersAccepted: 1249,
        ordersRejected: 0,
        ordersFailed: 0,
        ordersRateLimited: 0,
        tradesExecuted: 876,
        droppedIterations: 27533,
        latencyMs: { p50: 33520.2, p95: 52389.5, p99: 53728.4 },
      },
    };
    const satText = renderHttp([saturated]);
    expect(satText).toContain('| 27,533 | 1,218 |');
  });

  it('keeps same-named HTTP scenarios from different machine cohorts separate', () => {
    const windows = { ...httpRun('s5-r1'), file: '20261216-155105-http-s5-r1.json' };
    const mac = { ...httpRun('s5-r1'), file: '20261216-180301-http-s5-r1.json' };
    const monitors = [
      { kind: 'monitor', label: 's5-r1', file: '20261216-155105-monitor-s5-r1.json', environment: { hardware: { platform: 'win32', cpuModel: '13th Gen Intel(R) Core(TM) i7-1355U' } }, summary: { cpuPercent: { mean: 50, max: 80 }, rssMB: { max: 100 } } },
      { kind: 'monitor', label: 's5-r1', file: '20261216-180301-monitor-s5-r1.json', environment: { hardware: { platform: 'darwin', cpuModel: 'Apple M1' } }, summary: { cpuPercent: { mean: 40, max: 70 }, rssMB: { max: 90 } } },
    ];
    const groups = groupHttpRuns([windows, mac], monitors);
    expect([...groups.keys()]).toEqual(['s5 (Windows / Intel i7-1355U)', 's5 (macOS / M1)']);
    expect(groups.get('s5 (Windows / Intel i7-1355U)')).toHaveLength(1);
    expect(groups.get('s5 (macOS / M1)')).toHaveLength(1);
    const text = renderHttp([windows, mac], monitors);
    expect(text).toContain('Windows / Intel i7-1355U');
    expect(text).toContain('macOS / M1');
  });

  it('joins server CPU and memory from the monitor with the same label', () => {
    const monitor = { kind: 'monitor', label: 's3-r1', summary: { cpuPercent: { mean: 85, max: 99 }, rssMB: { max: 310 } } };
    const text = renderHttp([httpRun('s3-r1')], [monitor]);
    expect(text).toContain('85 / 99');
    expect(text).toContain('310');
  });

  it('renders read-endpoint summary and per-endpoint latencies without fabricating missing target rate', () => {
    const readsResult = {
      kind: 'reads',
      label: 'reads-300',
      summary: {
        requests: 5627,
        requestsPerSec: 140.69,
        failedRate: 0,
        latencyMs: { p50: 3952.33, p95: 12047.95, p99: 13961.54 },
        perEndpoint: {
          instruments: { avg: 9266.52, p50: 10452.39, p95: 14353.32, p99: 15021.71, max: 15313.49 },
        },
      },
    };
    const monitor = { kind: 'monitor', label: 'reads-300', summary: { cpuPercent: { mean: 67, max: 178.4 }, rssMB: { max: 377.6 } } };
    const text = renderReads(readsResult, [monitor]);
    expect(text).toContain('not recorded in JSON (run label: reads-300)');
    expect(text).toContain('| reads-300 |');
    expect(text).toContain('| 5,627 | 140.69 | 0% |');
    expect(text).toContain('| instruments | 9,266.52 | 10,452.39 | 14,353.32 | 15,021.71 | 15,313.49 |');
    expect(text).toContain('67 / 178.4');
    expect(text).toContain('377.6');
  });

  it('renders WebSocket target vs achieved publishing rate, dropped connections, and join latency', () => {
    const wsResult = {
      kind: 'ws',
      config: { connections: 1000, workers: 4, targetOrdersPerSec: 20, authenticated: true },
      results: {
        connections: { connected: 1000, failedPercent: 0, droppedDuringTest: 0 },
        connectMs: { p50: 648.42, p95: 855.45, p99: 914.5 },
        joinMs: { p50: 959.44, p95: 1284.91, p99: 1382.02 },
        publishing: { ordersAccepted: 200, achievedOrdersPerSec: 8.1 },
        delivery: { expectedMessages: 200000, deliveredMessages: 200000, lossPercent: 0, latencyMs: { p50: 81.07, p95: 126.4, p99: 146.42 } },
        serverMemoryPerConnectionKB: 182.7,
      },
    };
    const text = renderWs(wsResult);
    expect(text).toContain('target publishing rate: 20 orders/s, achieved: 8.1 orders/s');
    expect(text).toContain('Market join p50 / p95 / p99 (ms)');
    expect(text).toContain('| 1,000 | 0% | 0 | 648.4 / 855.5 / 914.5 | 959.4 / 1,284.9 / 1,382 | 81.1 / 126.4 / 146.4 | 200,000 of 200,000 | 0% | 182.7 |');
  });
});
