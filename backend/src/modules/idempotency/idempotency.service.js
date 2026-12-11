import { IdempotencyRecord } from './idempotency.model.js';
import { runInTransaction } from '../../utils/transaction.js';
import { AppError } from '../../utils/AppError.js';

function replayOf(record, { requestHash, route }) {
  if (record.requestHash !== requestHash || record.route !== route) {
    throw AppError.unprocessable(
      'This Idempotency-Key was already used for a different request',
      'IDEMPOTENCY_KEY_REUSED'
    );
  }
  return { status: record.responseStatus, body: record.responseBody, replayed: true };
}

/**
 * Runs `execute(session)` at most once per (user, key).
 * `execute` must return { status, body }. The saved response is written in the SAME
 * transaction as the work itself, so the record exists if and only if the work committed.
 */
export async function runIdempotent({ userId, key, route, requestHash }, execute) {
  const existing = await IdempotencyRecord.findOne({ userId, key }).lean();
  if (existing) return replayOf(existing, { requestHash, route });

  try {
    const outcome = await runInTransaction(async (session) => {
      const result = await execute(session);
      await IdempotencyRecord.create(
        [{ userId, key, route, requestHash, responseStatus: result.status, responseBody: result.body }],
        { session }
      );
      return result;
    });
    return { ...outcome, replayed: false };
  } catch (err) {
    // We lost a race with an identical concurrent request that committed first.
    const lostRace = err?.code === 11000 || err?.code === 'DUPLICATE_LEDGER_TRANSACTION';
    if (lostRace) {
      const winner = await IdempotencyRecord.findOne({ userId, key }).lean();
      if (winner) return replayOf(winner, { requestHash, route });
    }
    throw err;
  }
}