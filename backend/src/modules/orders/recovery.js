import { logger } from '../../config/logger.js';
import { AppError } from '../../utils/AppError.js';
import { runInTransaction } from '../../utils/transaction.js';
import { orderQueue } from '../../utils/keyedQueue.js';
import { Instrument } from '../assets/instrument.model.js';
import { INSTRUMENT_STATUS } from '../assets/assets.constants.js';
import { recordAudit } from '../audit/audit.service.js';
import { Order } from './order.model.js';
import { ORDER_STATUS, ACTIVE_STATUSES } from './orders.constants.js';
import { getMarketState, discardMarket, noteFailure, FAILURE_LIMIT, FAILURE_WINDOW_MS } from './marketState.js';
import { inspectMarket, verifyMarketInvariants } from './orders.invariants.js';
import { publishMarketStatus } from '../market-data/marketEvents.js';
/** Stops trading in a market and records why. Does nothing if it is already halted. */
export async function autoHaltMarket(instrumentId, problems) {
  logger.error({ instrumentId: String(instrumentId), problems: problems.slice(0, 5) }, 'Halting market automatically');
  try {
    let halted = false;
    await runInTransaction(async (session) => {
      const outcome = await Instrument.updateOne(
        { _id: instrumentId, status: INSTRUMENT_STATUS.ACTIVE },
        { $set: { status: INSTRUMENT_STATUS.HALTED } },
        { session }
      );
      halted = outcome.modifiedCount === 1;
      if (halted) {
        await recordAudit(
          {
            actorId: null,
            action: 'MARKET_AUTO_HALTED',
            entityType: 'Instrument',
            entityId: instrumentId,
            meta: { problems: problems.slice(0, 20) },
          },
          session
        );
      }
    });
    if (halted) publishMarketStatus(instrumentId, INSTRUMENT_STATUS.HALTED);
  } catch (err) {
    logger.error({ err, instrumentId: String(instrumentId) }, 'Could not halt the market');
  }
}
/**
 * Called when processing an order or a cancel failed unexpectedly. The in-memory book may now
 * disagree with the database, so throw it away (it is rebuilt on next use). If this keeps
 * happening, something is systematically wrong: stop trading in that market.
 */
export async function registerMarketFailure(instrumentId, err) {
  discardMarket(instrumentId);
  const failures = noteFailure(instrumentId);
  if (failures >= FAILURE_LIMIT) {
    await autoHaltMarket(instrumentId, [
      `${failures} failures within ${FAILURE_WINDOW_MS / 1000}s; last error: ${err?.message ?? 'unknown'}`,
    ]);
  }
}

/**
 * Run once at startup, before the server accepts traffic: for every market with unfinished
 * business, rebuild its order book from the database (cancelling interrupted orders) and verify it.
 * A market that cannot be rebuilt or fails verification is halted; the others carry on.
 */
export async function recoverMarkets() {
  const summary = { markets: 0, abortedOrders: 0, halted: [] };
  summary.abortedOrders = await Order.countDocuments({ status: ORDER_STATUS.ACCEPTED });

  const instrumentIds = await Order.distinct('instrumentId', {
    status: { $in: [ORDER_STATUS.ACCEPTED, ...ACTIVE_STATUSES] },
  });

  for (const id of instrumentIds) {
    summary.markets += 1;
    try {
      const report = await verifyMarketInvariants(id); // loads the market (and cleans up) inside its queue
      if (!report.ok) {
        await autoHaltMarket(id, report.problems);
        summary.halted.push(String(id));
      }
    } catch (err) {
      logger.error({ err, instrumentId: String(id) }, 'Market recovery failed');
      await autoHaltMarket(id, [err.message]);
      summary.halted.push(String(id));
    }
  }
  return summary;
}

// ---------- admin tools ----------

async function assertInstrumentExists(instrumentId) {
  if (!(await Instrument.exists({ _id: instrumentId }))) {
    throw AppError.notFound('Instrument not found', 'INSTRUMENT_NOT_FOUND');
  }
}

export async function getMarketInvariants(instrumentId) {
  await assertInstrumentExists(instrumentId);
  return verifyMarketInvariants(instrumentId);
}

/** Throws unless the market passes every consistency check. Used before resuming a halted market. */
export async function assertMarketConsistent(instrumentId) {
  const report = await getMarketInvariants(instrumentId);
  if (!report.ok) {
    throw AppError.conflict(
      'The market failed its consistency checks, so it cannot be resumed yet',
      'MARKET_INCONSISTENT',
      { problems: report.problems.slice(0, 20) }
    );
  }
}

/** Throws the in-memory book away and rebuilds it from the database, then reports on it. */
export async function rebuildMarket(instrumentId) {
  await assertInstrumentExists(instrumentId);
  const id = String(instrumentId);
  return orderQueue.run(id, async () => {
    discardMarket(id);
    await getMarketState(id);
    return inspectMarket(id);
  });
}