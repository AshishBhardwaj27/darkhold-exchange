import { AssetUnit } from '../assets/assetUnit.model.js';
import { UNIT_STATUS } from '../assets/assets.constants.js';
import { releaseFunds } from '../wallet/wallet.service.js';
import { Order } from './order.model.js';
import { ORDER_STATUS, SIDE } from './orders.constants.js';
import { divergence } from './orders.errors.js';
import { AppError } from '../../utils/AppError.js';
import { mulPaise, formatPaise } from '../../utils/money.js';
import { runInTransaction } from '../../utils/transaction.js';

// Everything here must run inside a transaction (a session is always passed in).

/** Locks `quantity` of the seller's free tickets for a sell order. */
export async function lockUnits({ userId, instrumentId, quantity, orderId }, session) {
  const units = await AssetUnit.find({ ownerId: userId, instrumentId, status: UNIT_STATUS.OWNED })
    .sort({ _id: 1 })
    .limit(quantity)
    .select('_id')
    .session(session)
    .lean();

  if (units.length < quantity) {
    throw AppError.unprocessable(
      `You have ${units.length} ticket(s) of this item available to sell (tickets already listed are not available), but this order needs ${quantity}`,
      'INSUFFICIENT_UNITS',
      { availableUnits: units.length, requiredUnits: quantity }
    );
  }

  // The status filter makes this safe even if something else grabs a ticket at the same moment.
  const result = await AssetUnit.updateMany(
    { _id: { $in: units.map((u) => u._id) }, ownerId: userId, status: UNIT_STATUS.OWNED },
    { $set: { status: UNIT_STATUS.LOCKED_ORDER, lockedByOrderId: orderId } },
    { session }
  );
  if (result.modifiedCount !== quantity) {
    throw AppError.conflict('Some of your tickets were just used by another action. Please try again.', 'UNITS_UNAVAILABLE');
  }
}

/** Moves `quantity` tickets locked by a sell order to the buyer. Returns their ids. */
export async function transferUnits({ sellOrderId, buyerId, quantity }, session) {
  const units = await AssetUnit.find({ lockedByOrderId: sellOrderId, status: UNIT_STATUS.LOCKED_ORDER })
    .sort({ _id: 1 })
    .limit(quantity)
    .select('_id')
    .session(session)
    .lean();
  if (units.length !== quantity) {
    throw divergence(`Sell order ${sellOrderId} holds ${units.length} tickets but a trade needs ${quantity}`);
  }

  const ids = units.map((u) => u._id);
  const result = await AssetUnit.updateMany(
    { _id: { $in: ids }, lockedByOrderId: sellOrderId, status: UNIT_STATUS.LOCKED_ORDER },
    { $set: { ownerId: buyerId, status: UNIT_STATUS.OWNED, lockedByOrderId: null } },
    { session }
  );
  if (result.modifiedCount !== quantity) {
    throw divergence(`Could not transfer ${quantity} tickets of sell order ${sellOrderId}`);
  }
  return ids;
}

/**
 * Gives back whatever a finished-or-cancelled order is still holding:
 * a BUY gets its unused reserve back, a SELL gets its unsold tickets back.
 */
export async function releaseOrderHoldings({ order, remainingQuantity }, session) {
  if (remainingQuantity <= 0) return;

  if (order.side === SIDE.BUY) {
    await releaseFunds(
      {
        userId: String(order.userId),
        amountPaise: mulPaise(order.reservePricePaise, remainingQuantity),
        ref: `order:${order._id}:final`,
        description: `Unused reserve of order ${order._id} (${formatPaise(order.reservePricePaise)} per ticket)`,
      },
      session
    );
    return;
  }

  const result = await AssetUnit.updateMany(
    { lockedByOrderId: order._id, status: UNIT_STATUS.LOCKED_ORDER },
    { $set: { status: UNIT_STATUS.OWNED, lockedByOrderId: null } },
    { session }
  );
  if (result.modifiedCount !== remainingQuantity) {
    throw divergence(`Order ${order._id} should hold ${remainingQuantity} tickets but held ${result.modifiedCount}`);
  }
}

/**
 * Cancels an order that never made it past ACCEPTED (a failure, or a crash between the two
 * transactions) and gives back its money or tickets. Safe to call twice: the second call finds nothing to do.
 */
export async function abortAcceptedOrder(orderId, reason) {
  await runInTransaction(async (session) => {
    const order = await Order.findOne({ _id: orderId, status: ORDER_STATUS.ACCEPTED }).session(session).lean();
    if (!order) return;

    await releaseOrderHoldings({ order, remainingQuantity: order.quantity - order.filledQuantity }, session);
    await Order.updateOne(
      { _id: orderId },
      { $set: { status: ORDER_STATUS.CANCELLED, cancelReason: reason } },
      { session }
    );
  });
}