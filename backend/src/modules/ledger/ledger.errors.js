import { AppError } from '../../utils/AppError.js';

// Our own code built a bad transfer: a programming bug, so it is a 500.
export const invalidTransfer = (message) => new AppError(500, 'INVALID_LEDGER_TRANSFER', message);

export const duplicateLedgerTransaction = () =>
  AppError.conflict('This financial operation was already processed', 'DUPLICATE_LEDGER_TRANSACTION');