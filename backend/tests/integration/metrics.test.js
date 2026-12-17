import { describe, it, expect } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { createMetricsRouter } from '../../src/modules/metrics/metrics.routes.js';

describe('benchmark metrics endpoint', () => {
  it('reports process counters in a stable shape', async () => {
    const app = express();
    app.use('/internal', createMetricsRouter());

    const res = await request(app).get('/internal/metrics');
    expect(res.status).toBe(200);
    expect(res.body.cpu.userMicros).toBeGreaterThan(0);
    expect(res.body.eventLoop.activeMs).toBeGreaterThanOrEqual(0);
    expect(res.body.memory.rssMB).toBeGreaterThan(0);
    expect(res.body.server.nodeVersion).toBe(process.version);
    expect(res.body.server.config).toHaveProperty('orderQueueMaxDepth');
  });

  it('exposes pipeline diagnostics and reset under the internal metrics path', async () => {
    const app = express();
    app.use('/internal', createMetricsRouter());

    const snapshot = await request(app).get('/internal/metrics/pipeline');
    expect(snapshot.status).toBe(200);
    expect(snapshot.body).toHaveProperty('enabled');
    expect(snapshot.body).toHaveProperty('mongo.commands');

    const reset = await request(app).post('/internal/metrics/pipeline/reset');
    expect(reset.status).toBe(204);
  });

  it('is not exposed by the real application unless BENCH_METRICS is switched on', async () => {
    const res = await request(createApp()).get('/internal/metrics');
    expect(res.status).toBe(404);
  });
});
