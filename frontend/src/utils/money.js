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