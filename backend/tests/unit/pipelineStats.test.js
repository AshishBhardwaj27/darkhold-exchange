import { describe, it, expect } from 'vitest';
import { EventEmitter } from 'node:events';
import { createPipelineStats } from '../../src/modules/metrics/pipelineStats.js';
import { renderPipeline } from '../../benchmarks/lib/markdown.js';

describe('pipeline stats', () => {
  it('does nothing and returns the work result when disabled', async () => {
    const stats = createPipelineStats({ enabled: false });
    expect(await stats.time('x', async () => 42)).toBe(42);
    expect(stats.timeSync('y', () => 7)).toBe(7);
    stats.record('z', 5);
    expect(stats.snapshot().stages).toEqual({});
  });

  it('records timings when enabled, and still passes errors through', async () => {
    const stats = createPipelineStats({ enabled: true });
    await stats.time('step', async () => new Promise((resolve) => setTimeout(resolve, 5)));
    await expect(stats.time('step', async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    stats.record('manual', 10);
    const { stages } = stats.snapshot();
    expect(stages.step.count).toBe(2);
    expect(stages.manual).toMatchObject({ count: 1, mean: 10, p50: 10, max: 10 });
  });

  it('counts MongoDB commands per collection, tallies error names, ignores housekeeping, and resets', () => {
    const stats = createPipelineStats({ enabled: true });
    const client = new EventEmitter();
    stats.installCommandMonitor(client);
    client.emit('commandStarted', { requestId: 1, commandName: 'find', command: { find: 'wallets' } });
    client.emit('commandSucceeded', { requestId: 1, commandName: 'find', duration: 2 });
    client.emit('commandStarted', { requestId: 2, commandName: 'update', command: { update: 'wallets' } });
    client.emit('commandFailed', { requestId: 2, commandName: 'update', duration: 4, failure: { codeName: 'WriteConflict' } });
    client.emit('commandStarted', { requestId: 3, commandName: 'hello', command: { hello: 1 } });
    client.emit('commandSucceeded', { requestId: 3, commandName: 'hello', duration: 1 });
    client.emit('commandFailed', { requestId: 4, commandName: 'commitTransaction', duration: 3, failure: { name: 'MongoServerError', code: 112 } });
    const { mongo } = stats.snapshot();
    expect(mongo.commands).toBe(3);
    expect(mongo.totalMs).toBe(9);
    expect(mongo.byCommand['find wallets']).toMatchObject({ count: 1, totalMs: 2 });
    expect(mongo.byCommand['update wallets']).toMatchObject({ count: 1, failed: 1 });
    expect(mongo.byCommand.commitTransaction).toMatchObject({ count: 1, failed: 1 });
    expect(mongo.failures).toEqual({ WriteConflict: 1, MongoServerError: 1 });
    stats.reset();
    expect(stats.snapshot().mongo.commands).toBe(0);
    expect(stats.snapshot().mongo.failures).toEqual({});
  });

  it('times requests by route', () => {
    const stats = createPipelineStats({ enabled: true });
    const res = new EventEmitter();
    stats.httpTimer()({ method: 'POST', baseUrl: '/api/v1', route: { path: '/orders' } }, res, () => {});
    res.emit('finish');
    expect(stats.snapshot().http['POST /api/v1/orders'].count).toBe(1);
  });
});

describe('pipeline report section', () => {
  it('says "not measured yet" when there are no runs, and shows measured values otherwise', () => {
    expect(renderPipeline([])).toContain('Not measured yet');
    const run = {
      label: 'pipeline-1vu',
      config: { concurrency: 1 },
      results: {
        orders: 100, ordersPerSec: 9.5, clientMs: { p50: 100, p95: 150 }, serverHandlerMs: { p50: 98, p95: 140 },
        stages: { '2.2 transaction A (accept)': { count: 100, mean: 30, p50: 29, p95: 40, p99: 45 } },
        mongo: { commandsPerOrder: 20, msPerOrder: 55, byCommand: { 'insert trades': { count: 600, totalMs: 1500, failed: 0 } }, failures: { WriteConflict: 2 } },
      },
    };
    const text = renderPipeline([run]);
    expect(text).toContain('pipeline-1vu');
    expect(text).toContain('2.2 transaction A (accept)');
    expect(text).toContain('| insert trades | 6 | 15 | 0 |');
    expect(text).toContain('WriteConflict ×2');
    expect(text).toContain('sub-stage counts can exceed the order count');
  });
});
