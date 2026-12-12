import {
  SIDE,
  ORDER_TYPE,
  ORDER_STATUS as ENGINE_STATUS,
  CANCEL_REASON as ENGINE_CANCEL_REASON,
} from '../matching-engine/index.js';

export { SIDE, ORDER_TYPE };

// ACCEPTED = tickets or money are held and the order is waiting to be matched.
// It only exists briefly; the matching engine never sees it.
export const ORDER_STATUS = Object.freeze({ ACCEPTED: 'ACCEPTED', ...ENGINE_STATUS });
export const ACTIVE_STATUSES = Object.freeze([ORDER_STATUS.OPEN, ORDER_STATUS.PARTIALLY_FILLED]);

export const CANCEL_REASON = Object.freeze({
  ...ENGINE_CANCEL_REASON,
  SETTLEMENT_FAILED: 'SETTLEMENT_FAILED',
  ABANDONED_ON_RESTART: 'ABANDONED_ON_RESTART',
});

export const MAX_ORDER_QUANTITY = 1000;
export const MAX_ORDER_PRICE_PAISE = 1_000_000_000;

// Business-rule rejections worth recording for analytics.
export const REJECTION_CODES = new Set([
  'PRICE_ABOVE_COLLAR',
  'PRICE_BELOW_MINIMUM',
  'INVALID_PRICE_TICK',
  'INSUFFICIENT_FUNDS',
  'INSUFFICIENT_UNITS',
  'UNITS_UNAVAILABLE',
  'MARKET_HALTED',
]);