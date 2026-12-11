import { invalidTransfer } from './ledger.errors.js';

export const ACCOUNT = Object.freeze({
  EXTERNAL_BANK: 'EXTERNAL:BANK', // simulated outside world (deposits come from it)
  userAvailable: (userId) => `USER:${userId}:AVAILABLE`,
  userLocked: (userId) => `USER:${userId}:LOCKED`,
});

const USER_ACCOUNT = /^USER:([a-f0-9]{24}):(AVAILABLE|LOCKED)$/;

export function parseAccount(account) {
  if (account === ACCOUNT.EXTERNAL_BANK) return { kind: 'EXTERNAL' };
  const match = typeof account === 'string' ? USER_ACCOUNT.exec(account) : null;
  if (!match) throw invalidTransfer(`Unknown ledger account: ${account}`);
  return { kind: 'USER', userId: match[1], bucket: match[2] };
}
