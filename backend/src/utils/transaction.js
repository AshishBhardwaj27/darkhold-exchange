import mongoose from 'mongoose';

const TRANSACTION_OPTIONS = {
  readConcern: { level: 'snapshot' },
  writeConcern: { w: 'majority' },
  readPreference: 'primary',
};

/**
 * Runs `work(session)` inside a MongoDB transaction.
 *
 * IMPORTANT: on a write conflict the driver runs `work` AGAIN from the start.
 *  - Do not send emails, emit sockets or call other services inside `work`.
 *  - Pass `session` to EVERY database call. A call without it silently runs
 *    OUTSIDE the transaction and will not be rolled back.
 */
export async function runInTransaction(work) {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await work(session);
    }, TRANSACTION_OPTIONS);
    return result;
  } finally {
    await session.endSession();
  }
}