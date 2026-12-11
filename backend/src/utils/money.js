// All money is an integer number of paise. Floating point is never used for amounts.

export const PAISE_PER_RUPEE = 100;

export const isSafePaise = (value) => Number.isSafeInteger(value) && value >= 0;

export function assertPositivePaise(value, name = 'amount') {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new TypeError(`${name} must be a positive integer number of paise`);
  }
  return value;
}

/** unit price x quantity, refusing results too large to represent exactly. */
export function mulPaise(unitPaise, quantity) {
  const total = unitPaise * quantity;
  if (!Number.isSafeInteger(total)) throw new RangeError('Amount is too large');
  return total;
}

/**
 * floor(paise * bps / 10000), e.g. a 1.2x multiplier is 12000 bps.
 * BigInt keeps the intermediate product exact.
 */
export function multiplyBps(paise, bps) {
  if (!isSafePaise(paise)) throw new TypeError('paise must be a non-negative integer');
  if (!Number.isSafeInteger(bps) || bps < 0) throw new TypeError('bps must be a non-negative integer');
  const result = (BigInt(paise) * BigInt(bps)) / 10000n;
  if (result > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('Amount is too large');
  return Number(result);
}

/** Display only: 240000 -> "₹2,400.00". Uses integer maths, never floats. */
export function formatPaise(paise) {
  const sign = paise < 0 ? '-' : '';
  const abs = Math.abs(paise);
  const rupees = Math.floor(abs / PAISE_PER_RUPEE);
  const remainder = abs % PAISE_PER_RUPEE;
  return `${sign}₹${rupees.toLocaleString('en-IN')}.${String(remainder).padStart(2, '0')}`;
}