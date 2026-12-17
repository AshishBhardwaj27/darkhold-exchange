import { randomUUID } from 'node:crypto';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import pinoHttp from 'pino-http';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { isDbConnected } from './config/db.js';
import { globalRateLimiter } from './middleware/rateLimiter.js';
import { notFoundHandler, errorHandler } from './middleware/errorHandler.js';
import { apiRouter } from './routes/index.js';
import { createMetricsRouter } from './modules/metrics/metrics.routes.js';
import { pipelineStats } from './modules/metrics/pipelineStats.js';
const allowedOrigins = env.CORS_ORIGIN.split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

export function createApp() {
  const app = express();
  // Handler time per route (traced benchmark runs only)
  if (pipelineStats.enabled) app.use(pipelineStats.httpTimer());
  app.disable('x-powered-by');

  app.use(
    pinoHttp({
      logger,
      // A unique id per request, returned in the X-Request-Id header and in error bodies,
      // so a user's error report can be matched to the exact log lines.
      genReqId: (req, res) => {
        const id = randomUUID();
        res.setHeader('X-Request-Id', id);
        return id;
      },
      customLogLevel: (req, res, err) => {
        if (err || res.statusCode >= 500) return 'error';
        if (res.statusCode >= 400) return 'warn';
        return 'info';
      },
      serializers: {
        req: (req) => ({ id: req.id, method: req.method, url: req.url }),
        res: (res) => ({ statusCode: res.statusCode }),
      },
      autoLogging: { ignore: (req) => req.url === '/health' },
    })
  );

  app.use(helmet());
  app.use(
    cors({
      origin: allowedOrigins, // anything not in this list gets no CORS headers
      methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key'],
      exposedHeaders: [
        'X-Request-Id',
        'Idempotent-Replayed',
        'RateLimit-Limit',
        'RateLimit-Remaining',
        'RateLimit-Reset',
        'Retry-After',
      ],
      maxAge: 600,
    })
  );

  // Liveness: is the process running?
  app.get('/health', (req, res) => {
    res.json({ status: 'ok', uptimeSeconds: Math.round(process.uptime()) });
  });

  // Readiness: can we actually serve traffic (database connected)?
  app.get('/ready', (req, res) => {
    const dbUp = isDbConnected();
    res.status(dbUp ? 200 : 503).json({
      status: dbUp ? 'ready' : 'not_ready',
      checks: { database: dbUp ? 'up' : 'down' },
    });
  });
  // Resource metrics for load tests. Off unless BENCH_METRICS=true.
  if (env.BENCH_METRICS) app.use('/internal', createMetricsRouter());
  app.use(express.json({ limit: '10kb' }));

  app.use('/api/v1', globalRateLimiter, apiRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}