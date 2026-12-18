import { publishCommit } from '../market-data/marketEvents.js';
import { performance } from 'node:perf_hooks';
import mongoose from 'mongoose';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { AppError } from '../../utils/AppError.js';
import { formatPaise, mulPaise } from '../../utils/money.js';
import { runInTransaction } from '../../utils/transaction.js';
import { orderQueue } from '../../utils/keyedQueue.js';
import { Order } from './order.model.js';
import { Trade } from './trade.model.js';
import {
  ORDER_STATUS,
  ORDER_TYPE,
  SIDE,
  CANCEL_REASON,
  ACTIVE_STATUSES,
  REJECTION_CODES,
} from './orders.constants.js';
import { divergence } from './orders.errors.js';
import { getMarketState, toEngineOrder } from './marketState.js';
import { registerMarketFailure } from './recovery.js';
import { lockUnits, transferUnits, releaseOrderHoldings, abortAcceptedOrder } from './orderHoldings.js';
import { getPricingContext } from '../assets/catalog.service.js';
import { assertLimitPrice } from '../assets/pricing.js';
import { INSTRUMENT_STATUS } from '../assets/assets.constants.js';
import { Wallet } from '../wallet/wallet.model.js';
import { ensureWallet, reserveFunds, settleTrade } from '../wallet/wallet.service.js';
import { IdempotencyRecord } from '../idempotency/idempotency.model.js';
import { recordRejectedOrder } from '../analytics/analytics.service.js';
import { pipelineStats } from '../metrics/pipelineStats.js';

// ---------- views ----------

export function toOrderView(order) {
  return {
    id: String(order._id),
    instrumentId: String(order.instrumentId),
    side: order.side,
    type: order.type,
    pricePaise: order.pricePaise,
    quantity: order.quantity,
    filledQuantity: order.filledQuantity,
    remainingQuantity: order.quantity - order.filledQuantity,
    status: order.status,
    cancelReason: order.cancelReason,
    sequence: order.sequence,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
  };
}

function toTradeView(trade, orderId) {
  const mine = String(orderId);
  return {
    id: String(trade._id),
    sequence: trade.sequence,
    pricePaise: trade.pricePaise,
    quantity: trade.quantity,
    side: String(trade.buyOrderId) === mine ? SIDE.BUY : SIDE.SELL,
    role: String(trade.takerOrderId) === mine ? 'TAKER' : 'MAKER',
    executedAt: trade.executedAt,
  };
}

/** An order and every trade it has taken part in so far, read fresh from the database. */
export async function buildOrderResponse(orderId, { userId } = {}) {
  const filter = { _id: orderId };
  if (userId) filter.userId = userId;
  const order = await Order.findOne(filter).lean();
  if (!order) throw AppError.notFound('Order not found', 'ORDER_NOT_FOUND');

  const trades = await Trade.find({ $or: [{ buyOrderId: order._id }, { sellOrderId: order._id }] })
    .sort({ sequence: 1 })
    .lean();
  return { order: toOrderView(order), trades: trades.map((t) => toTradeView(t, order._id)) };
}

export const getMyOrder = (userId, orderId) => buildOrderResponse(orderId, { userId });

// ---------- idempotency ----------

async function findReplay(userId, idempotency) {
  const record = await IdempotencyRecord.findOne({ userId, key: idempotency.key }).lean();
  if (!record) return null;
  if (record.requestHash !== idempotency.requestHash || record.route !== idempotency.route) {
    throw AppError.unprocessable(
      'This Idempotency-Key was already used for a different request',
      'IDEMPOTENCY_KEY_REUSED'
    );
  }
  return {
    status: record.responseStatus,
    body: await buildOrderResponse(record.responseBody.orderId),
    replayed: true,
  };
}

// ---------- step A: accept the order (money/tickets are held) ----------

async function reserveForBuy({ userId, orderId, type, reservePricePaise, quantity }, session) {
  const required = mulPaise(reservePricePaise, quantity);

  let wallet = await Wallet.findOne({ userId }).select('availablePaise').session(session).lean();
  if (!wallet) {
    await ensureWallet(userId, session);
    wallet = { availablePaise: 0 };
  }
  if (wallet.availablePaise < required) {
    const upTo = type === ORDER_TYPE.MARKET ? 'up to ' : '';
    throw AppError.unprocessable(
      `Insufficient funds: this order needs ${upTo}${formatPaise(required)} but you have ${formatPaise(wallet.availablePaise)} available`,
      'INSUFFICIENT_FUNDS',
      { requiredPaise: required, availablePaise: wallet.availablePaise }
    );
  }
  // The atomic check inside the ledger still guards against two orders racing for the same money.
  await reserveFunds({ userId, amountPaise: required, ref: `order:${orderId}` }, session);
}

function acceptOrder({ userId, orderId, sequence, body, idempotency }) {
  return runInTransaction(async (session) => {
    const { instrument, pricing } = await getPricingContext(body.instrumentId, session);
    if (instrument.status !== INSTRUMENT_STATUS.ACTIVE) {
      throw AppError.conflict('Trading in this market is currently halted', 'MARKET_HALTED');
    }

    // The anti-scalping collar. Never trust the price sent by the client.
    if (body.type === ORDER_TYPE.LIMIT) assertLimitPrice(pricing, body.pricePaise);

    let reservePricePaise = null;
    if (body.side === SIDE.BUY) {
      reservePricePaise = body.type === ORDER_TYPE.LIMIT ? body.pricePaise : pricing.maxResalePricePaise;
      await reserveForBuy(
        { userId, orderId, type: body.type, reservePricePaise, quantity: body.quantity },
        session
      );
    } else {
      await lockUnits({ userId, instrumentId: body.instrumentId, quantity: body.quantity, orderId }, session);
    }

    const [order] = await Order.create(
      [
        {
          _id: orderId,
          userId,
          instrumentId: body.instrumentId,
          side: body.side,
          type: body.type,
          pricePaise: body.pricePaise ?? null,
          quantity: body.quantity,
          filledQuantity: 0,
          status: ORDER_STATUS.ACCEPTED,
          sequence,
          reservePricePaise,
        },
      ],
      { session }
    );

    // Saved in the same transaction: the key exists if and only if the order does.
    await IdempotencyRecord.create(
      [
        {
          userId,
          key: idempotency.key,
          route: idempotency.route,
          requestHash: idempotency.requestHash,
          responseStatus: 201,
          responseBody: { orderId: String(orderId) },
        },
      ],
      { session }
    );
    return order.toObject();
  });
}

// ---------- step B: settle the engine's result (everything commits together) ----------

async function settleResult({ accepted, result }, session) {
  const takerId = String(accepted._id);
  const tradeDocs = [];

  if (result.trades.length > 0) {
    const makerIds = [...new Set(result.trades.map((t) => t.makerOrderId))];
    const makers = await pipelineStats.time('2.4a look up makers', () =>
      Order.find({ _id: { $in: makerIds } }).select('reservePricePaise').session(session).lean()
    );
    const reserveByOrder = new Map(makers.map((m) => [String(m._id), m.reservePricePaise]));
    reserveByOrder.set(takerId, accepted.reservePricePaise);

    for (const trade of result.trades) {
      // What the buyer reserved per ticket. The trade price can never exceed it.
      const reservePrice = reserveByOrder.get(trade.buyOrderId);
      if (!Number.isSafeInteger(reservePrice) || reservePrice < trade.price) {
        throw divergence(`Trade ${trade.sequence} is priced above what the buyer reserved`);
      }

      const tradeId = new mongoose.Types.ObjectId();
      const unitIds = await pipelineStats.time('2.4b move tickets (per trade)', () =>
        transferUnits({ sellOrderId: trade.sellOrderId, buyerId: trade.buyerId, quantity: trade.quantity }, session)
      );
      const ledgerTransaction = await pipelineStats.time('2.4c settle money (per trade)', () =>
        settleTrade(
          {
            tradeId: String(tradeId),
            buyerId: trade.buyerId,
            sellerId: trade.sellerId,
            paymentPaise: mulPaise(trade.price, trade.quantity),
            refundToBuyerPaise: mulPaise(reservePrice - trade.price, trade.quantity),
          },
          session
        )
      );

      tradeDocs.push({
        _id: tradeId,
        instrumentId: accepted.instrumentId,
        sequence: trade.sequence,
        pricePaise: trade.price,
        quantity: trade.quantity,
        buyOrderId: trade.buyOrderId,
        sellOrderId: trade.sellOrderId,
        buyerId: trade.buyerId,
        sellerId: trade.sellerId,
        takerOrderId: trade.takerOrderId,
        takerSide: trade.takerSide,
        unitIds,
        ledgerTxnId: ledgerTransaction._id,
        source: 'REAL',
        executedAt: new Date(),
      });
    }
    await pipelineStats.time('2.4d insert trades', () => Trade.insertMany(tradeDocs, { session }));
  }

  // Update every order the engine touched. Each update is CONDITIONAL on the previous state,
  // so if the database and the engine ever disagree, we find out here instead of corrupting data.
  const tradedByOrder = new Map();
  for (const trade of result.trades) {
    for (const id of [trade.buyOrderId, trade.sellOrderId]) {
      tradedByOrder.set(id, (tradedByOrder.get(id) ?? 0) + trade.quantity);
    }
  }
  for (const update of result.orderUpdates) {
    const isTaker = update.id === takerId;
    const previousFilled = update.filledQuantity - (tradedByOrder.get(update.id) ?? 0);
    const outcome = await pipelineStats.time('2.4e update orders (per order)', () => Order.updateOne(
      {
        _id: update.id,
        filledQuantity: previousFilled,
        status: { $in: isTaker ? [ORDER_STATUS.ACCEPTED] : ACTIVE_STATUSES },
      },
      { $set: { filledQuantity: update.filledQuantity, status: update.status, cancelReason: update.cancelReason } },
      { session }
    ));
    if (outcome.matchedCount !== 1) {
      throw divergence(`Order ${update.id} was not in the state the matching engine expected`);
    }
  }

    // A market order (or self-trade-stopped order) that ended with a remainder gives it back.
  if (result.order.status === ORDER_STATUS.CANCELLED) {
    await pipelineStats.time('2.4f release holdings', () =>
      releaseOrderHoldings({ order: accepted, remainingQuantity: result.order.remainingQuantity }, session)
    );
  }
  return tradeDocs;
}

async function matchAndSettle(accepted, state) {
  // Runs once and is NOT repeated if the transaction below retries: the engine result is just data.
  const result = pipelineStats.timeSync('2.3 matching engine', () => state.book.submit(toEngineOrder(accepted)));
  const tradeCount = result.trades.length;
  const tradeBucket = tradeCount === 0 ? 'no trades' : tradeCount === 1 ? '1 trade' : '2+ trades';
  const tradeDocs = await pipelineStats.time(`2.4 transaction B (${tradeBucket})`, () =>
    runInTransaction((session) => settleResult({ accepted, result }, session))
  );

  // Only now, after the commit, can anyone hear about it.
  pipelineStats.timeSync('2.5 publish events', () =>
    publishCommit({ state, instrumentId: accepted.instrumentId, result, tradeDocs })
  );
}

async function handleSettlementFailure(accepted, err) {
  logger.error(
    { err, orderId: String(accepted._id), instrumentId: String(accepted.instrumentId) },
    'Order settlement failed: discarding the in-memory book and cancelling the order'
  );
  await registerMarketFailure(accepted.instrumentId, err); // discards the book; halts the market after repeated failures
  try {
    await abortAcceptedOrder(accepted._id, CANCEL_REASON.SETTLEMENT_FAILED);
  } catch (abortErr) {
    // The order stays ACCEPTED; the next time the market loads, it is cancelled and refunded.
    logger.error({ err: abortErr, orderId: String(accepted._id) }, 'Could not cancel the failed order');
  }
}

// ---------- the whole pipeline ----------

async function recordRejection(err, userId, body) {
  if (!(err instanceof AppError) || !REJECTION_CODES.has(err.code)) return;
  await recordRejectedOrder({
    userId,
    instrumentId: body.instrumentId,
    side: body.side,
    type: body.type,
    pricePaise: body.pricePaise ?? null,
    quantity: body.quantity,
    reasonCode: err.code,
    message: err.message,
    details: err.details,
  });
}

async function processOrder({ userId, body, idempotency }) {
  const state = await pipelineStats.time('2.1 load market', () => getMarketState(body.instrumentId));
  const orderId = new mongoose.Types.ObjectId();
  const sequence = state.nextOrderSequence++; // gaps are fine; only uniqueness and order matter

  let accepted;
  try {
    accepted = await pipelineStats.time('2.2 transaction A (accept)', () =>
      acceptOrder({ userId, orderId, sequence, body, idempotency })
    );
  } catch (err) {
    // Two identical requests raced and the other one won: answer with its result.
    if (err?.code === 11000 && err.keyPattern && 'key' in err.keyPattern) {
      const replay = await findReplay(userId, idempotency);
      if (replay) return replay;
    }
    await recordRejection(err, userId, body); // outside the failed transaction
    throw err;
  }

  try {
    await matchAndSettle(accepted, state);
  } catch (err) {
    await handleSettlementFailure(accepted, err);
    throw new AppError(
      500,
      'ORDER_PROCESSING_FAILED',
      'We could not complete your order. No money or tickets were moved. Please try again.'
    );
  }

  return {
    status: 201,
    body: await pipelineStats.time('2.6 build response', () => buildOrderResponse(orderId)),
    replayed: false,
  };
}

export async function placeOrder({ userId, body, idempotency }) {
  const replay = await pipelineStats.time('0 replay check', () => findReplay(userId, idempotency));
  if (replay) return replay;

  if (orderQueue.depth(body.instrumentId) >= env.ORDER_QUEUE_MAX_DEPTH) {
    throw new AppError(503, 'MARKET_BUSY', 'This market is handling too many orders right now. Please try again shortly.');
  }
  const queuedAt = performance.now();
  return orderQueue.run(body.instrumentId, () => {
    pipelineStats.record('1 queue wait', performance.now() - queuedAt);
    return pipelineStats.time('2 in queue: total', () => processOrder({ userId, body, idempotency }));
  });
}