// The backend works in integer paise. We only convert to rupees for DISPLAY, using integer
// maths (never floating point) so amounts are always exact.

export function formatPaise(paise) {
  if (!Number.isSafeInteger(paise)) return '—';
  const sign = paise < 0 ? '-' : '';
  const abs = Math.abs(paise);
  const rupees = Math.trunc(abs / 100);
  const remainder = String(abs % 100).padStart(2, '0');
  return `${sign}₹${rupees.toLocaleString('en-IN')}.${remainder}`;
}

/** Basis points as a signed percentage: 500 -> "+5.00%", -250 -> "-2.50%". */
export function formatChangeBps(bps) {
  if (!Number.isSafeInteger(bps)) return '—';
  const sign = bps > 0 ? '+' : bps < 0 ? '-' : '';
  const abs = Math.abs(bps);
  return `${sign}${Math.trunc(abs / 100)}.${String(abs % 100).padStart(2, '0')}%`;
}

/** 12000 -> "1.20x" (a price-collar multiplier). */
export function formatMultiplier(bps) {
  const whole = Math.floor(bps / 10_000);
  const fraction = String(bps % 10_000).padStart(4, '0').replace(/0+$/, '').padEnd(2, '0');
  return `${whole}.${fraction}x`;
}

/** 230000 -> "2300", 230050 -> "2300.50": what we put into a price input box. */
export function paiseToRupeesInput(paise) {
  const whole = Math.trunc(paise / 100);
  const remainder = paise % 100;
  return remainder === 0 ? String(whole) : `${whole}.${String(remainder).padStart(2, '0')}`;
}

/** Average price per ticket in paise, rounded half up, from the total value and quantity. */
export function averagePricePaise(valuePaise, quantity) {
  if (!Number.isSafeInteger(valuePaise) || !Number.isSafeInteger(quantity) || quantity <= 0) return null;
  return Math.floor((2 * valuePaise + quantity) / (2 * quantity));
}