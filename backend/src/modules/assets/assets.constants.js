export const INSTRUMENT_STATUS = Object.freeze({ ACTIVE: 'ACTIVE', HALTED: 'HALTED' });

// OWNED = free to sell/transfer. LOCKED_* = held by an open sell order or auction.
export const UNIT_STATUS = Object.freeze({
  OWNED: 'OWNED',
  LOCKED_ORDER: 'LOCKED_ORDER',
  LOCKED_AUCTION: 'LOCKED_AUCTION',
});

// Resale multipliers in basis points (10,000 = 1.00x).
export const MIN_MULTIPLIER_BPS = 10_000;
export const MAX_MULTIPLIER_BPS = 50_000;
export const DEFAULT_MULTIPLIER_BPS = 12_000;

export const DEFAULT_TICK_SIZE_PAISE = 100; // prices move in ₹1 steps
export const MAX_GRANT_QUANTITY = 1000;