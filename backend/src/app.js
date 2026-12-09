import express from 'express';
import pinoHttp from 'pino-http';
import { logger } from './config/logger.js';
import { isDbConnected } from './config/db.js';

export function createApp() {
  const app = express();

  app.disable('x-powered-by'); // don't advertise "Express" to attackers (helmet in M2 also does this)

  app.use(
    pinoHttp({
      logger,
      // Log only what we actually need instead of every header
      serializers: {
        req: (req) => ({ id: req.id, method: req.method, url: req.url }),
        res: (res) => ({ statusCode: res.statusCode }),
      },
      // Health checks are called constantly by infrastructure; keep them out of the logs
      autoLogging: { ignore: (req) => req.url === '/health' },
    })
  ); // logs every request with timing
  app.use(express.json({ limit: '10kb' })); // request size limit (security requirement)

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

  // Anything not matched above
  app.use((req, res) => {
    res.status(404).json({
      error: {
        code: 'NOT_FOUND',
        message: `Route ${req.method} ${req.originalUrl} not found`,
      },
    });
  });

  return app;
}