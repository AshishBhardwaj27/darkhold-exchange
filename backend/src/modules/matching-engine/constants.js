export const SIDE = Object.freeze({ BUY: 'BUY', SELL: 'SELL' });

export const ORDER_TYPE = Object.freeze({ LIMIT: 'LIMIT', MARKET: 'MARKET' });

// ACCEPTED (before the engine sees the order) is a service-level status added in M5.
export const ORDER_STATUS = Object.freeze({
  OPEN: 'OPEN',
  PARTIALLY_FILLED: 'PARTIALLY_FILLED',
  FILLED: 'FILLED',
  CANCELLED: 'CANCELLED',
});

export const CANCEL_REASON = Object.freeze({
  USER_REQUESTED: 'USER_REQUESTED',
  UNFILLED_MARKET_REMAINDER: 'UNFILLED_MARKET_REMAINDER',
  SELF_TRADE_PREVENTED: 'SELF_TRADE_PREVENTED',
});