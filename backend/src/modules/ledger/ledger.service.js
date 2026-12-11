import { LedgerTransaction, LedgerEntry } from './ledger.model.js';
import { ENTRY_DIRECTION, TX_TYPE } from './ledger.constants.js';
import { parseAccount } from './accounts.js';
import { invalidTransfer, duplicateLedgerTransaction } from './ledger.errors.js';
import { Wallet } from '../wallet/wallet.model.js';
import { AppError } from '../../utils/AppError.js';

function validateTransfers(transfers) {
  if (!Array.isArray(transfers) || transfers.length === 0) {
    throw invalidTransfer('At least one transfer is required');
  }
  let total = 0;
  for (const transfer of transfers) {
    if (transfer === null || typeof transfer !== 'object') {
      throw invalidTransfer('Each transfer must be an object');
    }
    if (!Number.isSafeInteger(transfer.amountPaise) || transfer.amountPaise <= 0) {
      throw invalidTransfer('amountPaise must be a positive integer');
    }
    parseAccount(transfer.from);
    parseAccount(transfer.to);
    if (transfer.from === transfer.to) throw invalidTransfer('A transfer needs two different accounts');
    total += transfer.amountPaise;
  }
  if (!Number.isSafeInteger(total)) throw invalidTransfer('Total amount is too large');
}

// Net change per user wallet, in a fixed order (sorted by user id).
function walletDeltasOf(transfers) {
  const deltas = new Map();
  const add = (account, signedAmount) => {
    const parsed = parseAccount(account);
    if (parsed.kind !== 'USER') return; // the outside world has no wallet
    const entry = deltas.get(parsed.userId) ?? { userId: parsed.userId, available: 0, locked: 0 };
    if (parsed.bucket === 'AVAILABLE') entry.available += signedAmount;
    else entry.locked += signedAmount;
    deltas.set(parsed.userId, entry);
  };
  for (const transfer of transfers) {
    add(transfer.from, -transfer.amountPaise); // debit: balance goes down
    add(transfer.to, transfer.amountPaise); // credit: balance goes up
  }
  return [...deltas.values()].sort((a, b) => (a.userId < b.userId ? -1 : 1));
}

async function applyWalletDeltas(deltas, session) {
  for (const delta of deltas) {
    if (delta.available === 0 && delta.locked === 0) continue;

    // The filter IS the overdraft protection: the update only matches if the
    // balance is high enough, and check + change happen as one atomic step.
    const filter = { userId: delta.userId };
    if (delta.available < 0) filter.availablePaise = { $gte: -delta.available };
    if (delta.locked < 0) filter.lockedPaise = { $gte: -delta.locked };

    const result = await Wallet.updateOne(
      filter,
      { $inc: { availablePaise: delta.available, lockedPaise: delta.locked } },
      { session }
    );

    if (result.matchedCount === 0) {
      const exists = await Wallet.exists({ userId: delta.userId }).session(session);
      if (!exists) throw AppError.notFound('Wallet not found', 'WALLET_NOT_FOUND');
      throw AppError.unprocessable('Insufficient funds', 'INSUFFICIENT_FUNDS');
    }
  }
}

function entriesOf(transactionId, transfers) {
  return transfers.flatMap((transfer) => [
    { transactionId, account: transfer.from, direction: ENTRY_DIRECTION.DEBIT, amountPaise: transfer.amountPaise },
    { transactionId, account: transfer.to, direction: ENTRY_DIRECTION.CREDIT, amountPaise: transfer.amountPaise },
  ]);
}

/**
 * The ONLY way money moves. Each transfer is "take X from account A, give it to account B",
 * recorded as one debit entry and one credit entry (so debits always equal credits),
 * and the wallet balances are updated in the same transaction.
 *
 * Must run inside runInTransaction(); `session` is required.
 */
export async function postTransfers(
  { type, uniqueRef, transfers, actorId = null, description = '', meta },
  session
) {
  if (!session) throw invalidTransfer('postTransfers must run inside a transaction (session required)');
  if (!Object.values(TX_TYPE).includes(type)) throw invalidTransfer(`Unknown transaction type: ${type}`);
  if (typeof uniqueRef !== 'string' || uniqueRef.length === 0) throw invalidTransfer('uniqueRef is required');
  validateTransfers(transfers);

  // Already processed? (A concurrent duplicate is caught by the unique index below.)
  if (await LedgerTransaction.exists({ uniqueRef }).session(session)) {
    throw duplicateLedgerTransaction();
  }

  await applyWalletDeltas(walletDeltasOf(transfers), session);

  let ledgerTransaction;
  try {
    [ledgerTransaction] = await LedgerTransaction.create(
      [{ type, uniqueRef, actorId, description, meta }],
      { session }
    );
  } catch (err) {
    if (err?.code === 11000) throw duplicateLedgerTransaction();
    throw err;
  }

  await LedgerEntry.insertMany(entriesOf(ledgerTransaction._id, transfers), { session });
  return ledgerTransaction;
}