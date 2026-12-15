import { parseRupeesToPaise } from './orderMath.js';
import { formatPaise } from './money.js';

export const MIN_WALLET_PAISE = 100; // ₹1, same as the backend
export const MAX_WALLET_PAISE = 100_000_000; // ₹10,00,000 per transaction

/** Returns { paise } or { error }. kind is 'deposit' or 'withdraw'. */
export function validateWalletAmount({ input, kind, availablePaise }) {
  const paise = parseRupeesToPaise(input);
  if (paise === null) return { error: 'Enter an amount in rupees, for example 5000 or 5000.50' };
  if (paise < MIN_WALLET_PAISE) return { error: `The minimum is ${formatPaise(MIN_WALLET_PAISE)}` };
  if (paise > MAX_WALLET_PAISE) return { error: `The maximum per transaction is ${formatPaise(MAX_WALLET_PAISE)}` };
  if (kind === 'withdraw' && paise > availablePaise) {
    return { error: `You only have ${formatPaise(availablePaise)} available to withdraw` };
  }
  return { paise };
}