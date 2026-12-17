import mongoose from 'mongoose';
import { env } from './env.js';
import { logger } from './logger.js';
import { pipelineStats } from '../modules/metrics/pipelineStats.js';

export async function connectDb() {
  mongoose.connection.on('disconnected', () => logger.warn('MongoDB disconnected'));
  mongoose.connection.on('reconnected', () => logger.info('MongoDB reconnected'));

  await mongoose.connect(env.MONGODB_URI, {
    serverSelectionTimeoutMS: 5000, // give up after 5s instead of hanging
    monitorCommands: env.BENCH_TRACE, // count MongoDB commands in traced runs
  });
  pipelineStats.installCommandMonitor(mongoose.connection.getClient());

  // Our wallet and settlement code needs transactions, which require a replica set.
  // Check now so we fail loudly at startup instead of mysteriously in Milestone 3.
  const hello = await mongoose.connection.db.admin().command({ hello: 1 });

  if (!hello.setName) {
    throw new Error(
      'MongoDB is not running as a replica set. Transactions will not work. ' +
        'Start it with "docker compose up -d" from the repo root.'
    );
  }
  if (!hello.isWritablePrimary) {
    throw new Error(
      `Replica set "${hello.setName}" has no primary yet. Wait a few seconds and retry.`
    );
  }

  logger.info({ replicaSet: hello.setName }, 'MongoDB connected (replica set, primary)');
}

export async function disconnectDb() {
  await mongoose.disconnect();
}

export function isDbConnected() {
  return mongoose.connection.readyState === 1; // 1 = connected
}
// Builds every model's indexes. The ledger's safety depends on UNIQUE indexes,
// so we wait for them before accepting traffic.
export async function initModels() {
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
}