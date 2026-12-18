
import { eventBus, EVENTS } from './eventBus.js';
import { marketRoom, userRoom, AUCTIONS_ROOM } from './rooms.js';
import { logger } from '../../config/logger.js';
import { formatPaise } from '../../utils/money.js';
import { getTicker } from '../market-data/marketData.service.js';
import { auctionNotifications } from './auction.notifications.js';

const TICKER_THROTTLE_MS = 250;

// The same shape as the REST API's order object (minus timestamps).
const toSocketOrder = (order) => ({
  id: order.id,
  instrumentId: order.instrumentId,
  side: order.side,
  type: order.type,
  pricePaise: order.price,
  quantity: order.quantity,
  filledQuantity: order.filledQuantity,
  remainingQuantity: order.remainingQuantity,
  status: order.status,
  cancelReason: order.cancelReason,
  sequence: order.sequence,
});

function tradeNotifications(instrumentId, fill) {
  const tickets = fill.quantity === 1 ? '1 ticket' : `${fill.quantity} tickets`;
  const price = formatPaise(fill.pricePaise);
  const base = { type: 'TRADE_EXECUTED', createdAt: new Date().toISOString() };
  const data = { instrumentId, tradeId: fill.tradeId, quantity: fill.quantity, pricePaise: fill.pricePaise };

  return [
    {
      userId: fill.buyerId,
      notification: {
        ...base,
        title: 'Purchase completed',
        message: `You bought ${tickets} at ${price} each`,
        data: { ...data, side: 'BUY', orderId: fill.buyOrderId },
      },
    },
    {
      userId: fill.sellerId,
      notification: {
        ...base,
        title: 'Sale completed',
        message: `You sold ${tickets} at ${price} each`,
        data: { ...data, side: 'SELL', orderId: fill.sellOrderId },
      },
    },
  ];
}

/** Subscribes to the internal event bus and turns events into socket messages. Returns an "unsubscribe". */
export function registerBroadcasts(io) {
  const tickerTimers = new Map();

  // At most one ticker push per market per throttle window, however many trades happen.
  function scheduleTicker(instrumentId) {
    if (tickerTimers.has(instrumentId)) return;
    const timer = setTimeout(async () => {
      tickerTimers.delete(instrumentId);
      try {
        io.to(marketRoom(instrumentId)).emit('ticker:update', await getTicker(instrumentId));
      } catch (err) {
        logger.warn({ err, instrumentId }, 'Could not push ticker update');
      }
    }, TICKER_THROTTLE_MS);
    timer.unref();
    tickerTimers.set(instrumentId, timer);
  }

  const onCommit = (event) => {
    const room = marketRoom(event.instrumentId);

    if (event.bookChanges.length > 0) {
      io.to(room).emit('book:update', {
        instrumentId: event.instrumentId,
        epoch: event.epoch,
        seq: event.seq,
        changes: event.bookChanges,
      });
    }
    if (event.trades.length > 0) {
      io.to(room).emit('trade:executed', { instrumentId: event.instrumentId, trades: event.trades });
      scheduleTicker(event.instrumentId);
    }

    // Private: only the people whose orders changed.
    for (const order of event.orderUpdates) {
      io.to(userRoom(order.userId)).emit('order:update', { order: toSocketOrder(order) });
    }
    for (const fill of event.fills) {
      for (const { userId, notification } of tradeNotifications(event.instrumentId, fill)) {
        io.to(userRoom(userId)).emit('notification', notification);
      }
    }
  };

  const onStatus = ({ instrumentId, status }) => {
    io.to(marketRoom(instrumentId)).emit('market:status', { instrumentId, status });
  };

  // Logged out or suspended: their live connections must end too.
  const onSessionsRevoked = ({ userId }) => {
    io.in(userRoom(userId)).disconnectSockets(true);
  };

  const onAuctionCreated = ({ auction }) => {
    io.to(AUCTIONS_ROOM).emit('auction:created', { auction });
  };

  const onAuctionClosed = (event) => {
    io.to(AUCTIONS_ROOM).emit('auction:closed', { auction: event.auction });
    // Private: only the people involved.
    for (const { userId, notification } of auctionNotifications(event)) {
      io.to(userRoom(userId)).emit('notification', notification);
    }
  };

  eventBus.on(EVENTS.MARKET_COMMIT, onCommit);
  eventBus.on(EVENTS.MARKET_STATUS, onStatus);
  eventBus.on(EVENTS.USER_SESSIONS_REVOKED, onSessionsRevoked);
  eventBus.on(EVENTS.AUCTION_CREATED, onAuctionCreated);
  eventBus.on(EVENTS.AUCTION_CLOSED, onAuctionClosed);

  return () => {
    eventBus.off(EVENTS.MARKET_COMMIT, onCommit);
    eventBus.off(EVENTS.MARKET_STATUS, onStatus);
    eventBus.off(EVENTS.USER_SESSIONS_REVOKED, onSessionsRevoked);
    eventBus.off(EVENTS.AUCTION_CREATED, onAuctionCreated);
    eventBus.off(EVENTS.AUCTION_CLOSED, onAuctionClosed);
    for (const timer of tickerTimers.values()) clearTimeout(timer);
    tickerTimers.clear();
  };
}
