import { logger } from '../../config/logger.js';
import { emitSafely, EVENTS } from '../websocket/eventBus.js';

/** The only trade shape that may leave the building: no user ids, no order ids. */
export function toPublicTrade(trade) {
  return {
    id: String(trade._id),
    sequence: trade.sequence,
    pricePaise: trade.pricePaise,
    quantity: trade.quantity,
    takerSide: trade.takerSide,
    executedAt: trade.executedAt,
    source: trade.source ?? 'REAL',
  };
}

/**
 * Call AFTER the database transaction committed. Never throws.
 * `state` is the market's in-memory state; it owns the epoch and the update counter.
 */
export function publishCommit({ state, instrumentId, result, tradeDocs }) {
  try {
    const bookChanged = result.bookChanges.length > 0;
    if (bookChanged) state.bookSeq += 1;

    emitSafely(EVENTS.MARKET_COMMIT, {
      instrumentId: String(instrumentId),
      epoch: state.epoch,
      seq: bookChanged ? state.bookSeq : null,
      bookChanges: result.bookChanges,
      trades: tradeDocs.map(toPublicTrade),
      // private data for the websocket module: never forwarded to the market room
      fills: tradeDocs.map((doc) => ({
        tradeId: String(doc._id),
        sequence: doc.sequence,
        pricePaise: doc.pricePaise,
        quantity: doc.quantity,
        buyerId: String(doc.buyerId),
        sellerId: String(doc.sellerId),
        buyOrderId: String(doc.buyOrderId),
        sellOrderId: String(doc.sellOrderId),
      })),
      orderUpdates: result.orderUpdates,
    });
  } catch (err) {
    logger.error({ err }, 'Could not publish market events');
  }
}

export function publishMarketStatus(instrumentId, status) {
  emitSafely(EVENTS.MARKET_STATUS, { instrumentId: String(instrumentId), status });
}