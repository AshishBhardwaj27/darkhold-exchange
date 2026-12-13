import { OrderBook } from '../matching-engine/index.js';
import { AppError } from '../../utils/AppError.js';
import { Order } from './order.model.js';
import { Trade } from './trade.model.js';
import { ORDER_STATUS, ACTIVE_STATUSES, CANCEL_REASON } from './orders.constants.js';
import { abortAcceptedOrder } from './orderHoldings.js';
import { randomUUID } from 'node:crypto';
// instrumentId -> { book, nextOrderSequence }. This is a CACHE of what the database says.
const states = new Map();
const loading = new Map(); // instrumentId -> promise, so concurrent loads share one rebuild
const failures = new Map(); // instrumentId -> timestamps (ms) of recent failures

export const FAILURE_LIMIT = 3;
export const FAILURE_WINDOW_MS = 60_000;

/** Database order -> the plain object the matching engine expects. */
export function toEngineOrder(order) {
  return {
    id: String(order._id),
    userId: String(order.userId),
    instrumentId: String(order.instrumentId),
    side: order.side,
    type: order.type,
    price: order.pricePaise ?? null,
    quantity: order.quantity,
    filledQuantity: order.filledQuantity,
    sequence: order.sequence,
  };
}

async function loadMarket(instrumentId) {
  // Orders still in ACCEPTED here were interrupted (crash or failure between the two
  // transactions). Cancel them and give the money/tickets back; the user can resubmit.
  const stale = await Order.find({ instrumentId, status: ORDER_STATUS.ACCEPTED }).select('_id').lean();
  for (const { _id } of stale) await abortAcceptedOrder(_id, CANCEL_REASON.ABANDONED_ON_RESTART);

  const [resting, lastTrade, lastOrder] = await Promise.all([
    Order.find({ instrumentId, status: { $in: ACTIVE_STATUSES } }).sort({ sequence: 1 }).lean(),
    Trade.findOne({ instrumentId }).sort({ sequence: -1 }).select('sequence').lean(),
    Order.findOne({ instrumentId }).sort({ sequence: -1 }).select('sequence').lean(),
  ]);

  const book = new OrderBook(String(instrumentId), { lastTradeSequence: lastTrade?.sequence ?? 0 });
  for (const order of resting) book.loadResting(toEngineOrder(order)); // ascending sequence = original FIFO

  const problems = book.checkInvariants();
  if (problems.length > 0) {
    throw new AppError(500, 'BOOK_REBUILD_FAILED', 'The order book could not be rebuilt consistently', { problems });
  }
  // epoch changes every time the book is rebuilt; bookSeq counts published book changes within one epoch.
return { book, nextOrderSequence: (lastOrder?.sequence ?? 0) + 1, epoch: randomUUID(), bookSeq: 0 };
}

/** The market's in-memory state, rebuilt from the database the first time it is needed. */
export async function getMarketState(instrumentId) {
  const key = String(instrumentId);
  const existing = states.get(key);
  if (existing) return existing;

  let pending = loading.get(key);
  if (!pending) {
    pending = loadMarket(key)
      .then((state) => {
        states.set(key, state);
        return state;
      })
      .finally(() => loading.delete(key));
    loading.set(key, pending);
  }
  return pending;
}

/** Forget a market's in-memory state; the next use rebuilds it from the database. */
export function discardMarket(instrumentId) {
  states.delete(String(instrumentId));
}

/** Records a failure and returns how many happened within the last minute. */
export function noteFailure(instrumentId) {
  const key = String(instrumentId);
  const now = Date.now();
  const recent = (failures.get(key) ?? []).filter((time) => now - time < FAILURE_WINDOW_MS);
  recent.push(now);
  failures.set(key, recent);
  return recent.length;
}

/** Forget everything: simulates a server restart (used by tests and maintenance). */
export function resetAllMarkets() {
  states.clear();
  loading.clear();
  failures.clear();
}