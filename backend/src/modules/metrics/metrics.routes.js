import { Router } from 'express';
import mongoose from 'mongoose';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import { env } from '../../config/env.js';
import { pipelineStats } from './pipelineStats.js';

const toMB = (bytes) => Math.round((bytes / 1_048_576) * 10) / 10;
const toMs = (nanoseconds) => (Number.isFinite(nanoseconds) ? nanoseconds / 1e6 : null);

export function createMetricsRouter() {
  const delay = monitorEventLoopDelay({ resolution: 10 });
  delay.enable();
  let mongoVersion = null;

  const router = Router();

  router.get('/metrics', async (req, res) => {
    if (mongoVersion === null && mongoose.connection.readyState === 1) {
      try {
        mongoVersion = (await mongoose.connection.db.admin().command({ buildInfo: 1 })).version;
      } catch {
        mongoVersion = 'unknown';
      }
    }

    const memory = process.memoryUsage();
    const cpu = process.cpuUsage();
    const elu = performance.eventLoopUtilization();

    const body = {
      sampledAt: Date.now(),
      uptimeSeconds: process.uptime(),
      cpu: {
        userMicros: cpu.user,
        systemMicros: cpu.system
      },
      eventLoop: {
        activeMs: elu.active,
        idleMs: elu.idle,
        delayMs: {
          mean: toMs(delay.mean),
          p50: toMs(delay.percentile(50)),
          p99: toMs(delay.percentile(99)),
          max: toMs(delay.max)
        },
      },
      memory: {
        rssMB: toMB(memory.rss),
        heapUsedMB: toMB(memory.heapUsed),
        heapTotalMB: toMB(memory.heapTotal),
        externalMB: toMB(memory.external)
      },
      server: {
        nodeVersion: process.version,
        platform: process.platform,
        mongoVersion,
        config: {
          nodeEnv: env.NODE_ENV,
          logLevel: env.LOG_LEVEL,
          orderQueueMaxDepth: env.ORDER_QUEUE_MAX_DEPTH,
          rateLimitMax: env.RATE_LIMIT_MAX,
        },
      },
    };

    delay.reset();
    res.json(body);
  });

  router.get('/metrics/pipeline', (req, res) => res.json(pipelineStats.snapshot()));
  router.post('/metrics/pipeline/reset', (req, res) => {
    pipelineStats.reset();
    res.status(204).end();
  });

  return router;
}
