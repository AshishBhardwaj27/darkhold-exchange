import { logger } from '../../config/logger.js';
import { AppError } from '../../utils/AppError.js';
import { runInTransaction } from '../../utils/transaction.js';
import { orderQueue } from '../../utils/keyedQueue.js';
import { Order } from './order.model.js';
import { ORDER_STATUS, ACTIVE_STATUSES, CANCEL_REASON } from './orders.constants.js';
import { divergence } from './orders.errors.js';
import { getMarketState } from './marketState.js';
import { releaseOrderHoldings } from './orderHoldings.js';
import { buildOrderResponse } from './orders.service.js';
import { registerMarketFailure } from './recovery.js';
import { publishCommit } from '../market-data/marketEvents.js';

const notFound = () => AppError.notFound('Order not found', 'ORDER_NOT_FOUND');

async function cancelInQueue({ userId, orderId, instrumentId }) {
  const state = await getMarketState(instrumentId);

  // Read AGAIN now that it is our turn: the order may have been filled or cancelled while we waited.
  const order = await Order.findOne({ _id: orderId, userId }).lean();
  if (!order) throw notFound();

  if (order.status === ORDER_STATUS.CANCELLED) return buildOrderResponse(orderId, { userId }); // already done
  if (!ACTIVE_STATUSES.includes(order.status)) {
    throw AppError.conflict(
      `This order is ${order.status.toLowerCase()} and can no longer be cancelled`,
      'ORDER_NOT_CANCELLABLE'
    );
  }

  let result;
  try {
    result = state.book.cancel(String(order._id)); // takes it out of the in-memory book

    await runInTransaction(async (session) => {
      const outcome = await Order.updateOne(
        { _id: order._id, status: { $in: ACTIVE_STATUSES }, filledQuantity: order.filledQuantity },
        { $set: { status: ORDER_STATUS.CANCELLED, cancelReason: CANCEL_REASON.USER_REQUESTED } },
        { session }
      );
      if (outcome.matchedCount !== 1) throw divergence(`Order ${order._id} changed while it was being cancelled`);

      // Gives back the unused reserve (BUY) or the unsold tickets (SELL).
      await releaseOrderHoldings(
        { order, remainingQuantity: order.quantity - order.filledQuantity },
        session
      );
    });
  } catch (err) {
    logger.error({ err, orderId: String(order._id) }, 'Cancel failed: rebuilding the book from the database');
    await registerMarketFailure(instrumentId, err); // the book may no longer match the database
    throw new AppError(500, 'CANCEL_FAILED', 'We could not cancel your order. Nothing was changed. Please try again.');
  }

  publishCommit({ state, instrumentId, result, tradeDocs: [] }); // after the commit
  return buildOrderResponse(orderId, { userId });
}

/** Cancels my order. Safe to repeat: cancelling an already-cancelled order just returns it. */
export async function cancelOrder({ userId, orderId }) {
  const found = await Order.findOne({ _id: orderId, userId }).select('instrumentId').lean();
  if (!found) throw notFound();

  // Same queue as new orders, so a cancel and a fill can never interleave.
  return orderQueue.run(String(found.instrumentId), () =>
    cancelInQueue({ userId, orderId, instrumentId: found.instrumentId })
  );
}