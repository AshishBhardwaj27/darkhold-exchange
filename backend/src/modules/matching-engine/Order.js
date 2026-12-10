import { SIDE, ORDER_TYPE, ORDER_STATUS } from './constants.js';
import { EngineError, ENGINE_ERROR } from './errors.js';

const isNonEmptyString = (v) => typeof v === 'string' && v.length > 0;
const isPositiveSafeInteger = (v) => Number.isSafeInteger(v) && v > 0;

function invalid(message, details) {
  return new EngineError(ENGINE_ERROR.INVALID_ORDER, message, details);
}

/**
 * Validates raw input and builds the engine's internal order object.
 * Prices are integer paise. Quantities are positive integers.
 * Strings like "100" are rejected on purpose: no silent type coercion.
 */
export function createOrder(input, { allowPartiallyFilled = false } = {}) {
  if (input === null || typeof input !== 'object') {
    throw invalid('Order must be an object');
  }

  const { id, userId, instrumentId, side, type, quantity } = input;
  const price = input.price ?? null;
  const filledQuantity = input.filledQuantity ?? 0;
  const sequence = input.sequence ?? null;

  if (!isNonEmptyString(id)) throw invalid('id must be a non-empty string');
  if (!isNonEmptyString(userId)) throw invalid('userId must be a non-empty string');
  if (!isNonEmptyString(instrumentId)) throw invalid('instrumentId must be a non-empty string');
  if (!Object.values(SIDE).includes(side)) throw invalid('side must be BUY or SELL');

  if (type === ORDER_TYPE.LIMIT) {
    if (!isPositiveSafeInteger(price)) {
      throw invalid('Limit orders need a positive integer price (in paise)');
    }
  } else if (type === ORDER_TYPE.MARKET) {
    if (price !== null) throw invalid('Market orders must not have a price');
  } else {
    throw invalid('type must be LIMIT or MARKET');
  }

  if (!isPositiveSafeInteger(quantity)) {
    throw invalid('quantity must be a positive integer');
  }
  if (type === ORDER_TYPE.LIMIT && !Number.isSafeInteger(price * quantity)) {
    throw invalid('price x quantity exceeds the safe integer range');
  }

  if (!Number.isSafeInteger(filledQuantity) || filledQuantity < 0 || filledQuantity >= quantity) {
    throw invalid('filledQuantity must be an integer from 0 up to (but excluding) quantity');
  }
  if (!allowPartiallyFilled && filledQuantity !== 0) {
    throw invalid('A new order must have filledQuantity 0');
  }
  if (sequence !== null && !(Number.isSafeInteger(sequence) && sequence >= 0)) {
    throw invalid('sequence must be a non-negative integer when provided');
  }

  return {
    id,
    userId,
    instrumentId,
    side,
    type,
    price,
    quantity,
    filledQuantity,
    status: filledQuantity > 0 ? ORDER_STATUS.PARTIALLY_FILLED : ORDER_STATUS.OPEN,
    sequence,
    cancelReason: null,
    // Linked-list pointers used by PriceLevel. Never exposed outside the engine.
    prev: null,
    next: null,
  };
}

export const remainingQuantity = (order) => order.quantity - order.filledQuantity;

/** A safe copy for callers: no linked-list pointers, includes remainingQuantity. */
export function toPlainOrder(order) {
  return {
    id: order.id,
    userId: order.userId,
    instrumentId: order.instrumentId,
    side: order.side,
    type: order.type,
    price: order.price,
    quantity: order.quantity,
    filledQuantity: order.filledQuantity,
    remainingQuantity: remainingQuantity(order),
    status: order.status,
    sequence: order.sequence,
    cancelReason: order.cancelReason,
  };
}