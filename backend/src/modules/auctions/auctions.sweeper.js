import { logger } from '../../config/logger.js';
import { Auction } from './auction.model.js';
import { AUCTION_STATUS } from './auctions.constants.js';
import { expireAuction } from './auctions.service.js';

const SWEEP_INTERVAL_MS = 1000;
const BATCH_SIZE = 100;

/**
 * Closes every auction that is past its end and returns its tickets. Safe to run from several processes
 * at once: each closure is an atomic claim (ACTIVE and overdue to EXPIRED), so an auction closes exactly once.
 */
export async function sweepExpiredAuctions({ at = new Date() } = {}) {
  const due = await Auction.find({ status: AUCTION_STATUS.ACTIVE, endsAt: { $lte: at } })
    .sort({ endsAt: 1 })
    .limit(BATCH_SIZE)
    .select('_id')
    .lean();

  let expired = 0;
  for (const { _id } of due) {
    if (await expireAuction(_id)) expired += 1;
  }
  return { due: due.length, expired };
}

/** Runs one sweep immediately (recovers auctions that ended while the server was down), then every second. */
export function startAuctionSweeper({ intervalMs = SWEEP_INTERVAL_MS } = {}) {
  let running = false;
  const tick = async () => {
    if (running) return; // never overlap sweeps
    running = true;
    try {
      const result = await sweepExpiredAuctions();
      if (result.expired > 0) logger.info(result, 'Expired auctions closed');
    } catch (err) {
      logger.error({ err }, 'Auction expiry sweep failed');
    } finally {
      running = false;
    }
  };

  void tick();
  const timer = setInterval(tick, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}