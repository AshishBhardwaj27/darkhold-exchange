import { createServer } from 'node:http';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { connectDb, disconnectDb, initModels } from './config/db.js';
import { createApp } from './app.js';
import { recoverMarkets } from './modules/orders/recovery.js';

async function main() {
  await connectDb();
  await initModels();

  // Rebuild every active order book from the database, cancel interrupted orders and halt any
  // market that fails its consistency checks, BEFORE accepting any traffic.
  const recovery = await recoverMarkets();
  logger.info(recovery, 'Market recovery finished');
  if (recovery.halted.length > 0) {
    logger.error({ halted: recovery.halted }, 'Some markets were halted because their data is inconsistent');
  }

  const app = createApp();
  // We create the HTTP server explicitly because Socket.IO attaches to it in Milestone 7.
  const server = createServer(app);

  server.listen(env.PORT, () => {
    logger.info(`API listening on http://localhost:${env.PORT}`);
  });

  let shuttingDown = false;
  function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'Shutting down gracefully');

    server.close(async () => {
      await disconnectDb();
      logger.info('Shutdown complete');
      process.exit(0);
    });
    server.closeIdleConnections();

    // Give in-flight requests 3 seconds, then drop any connections still open.
    setTimeout(() => server.closeAllConnections(), 3000).unref();

    // Last resort if something else hangs.
    setTimeout(() => process.exit(1), 10_000).unref();
  }

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

process.on('unhandledRejection', (reason) => {
  logger.fatal({ err: reason }, 'Unhandled promise rejection');
  process.exit(1);
});

main().catch((err) => {
  logger.fatal({ err }, 'Failed to start server');
  process.exit(1);
});