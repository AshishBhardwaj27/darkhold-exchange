import { LedgerEntry, LedgerTransaction } from './ledger.model.js';
import { ENTRY_DIRECTION } from './ledger.constants.js';
import { ACCOUNT } from './accounts.js';
import { Wallet } from '../wallet/wallet.model.js';

const { DEBIT, CREDIT } = ENTRY_DIRECTION;

/**
 * Re-derives everything from the ledger and compares it with the wallet balances.
 * Returns { ok, problems, stats }. Reads the whole ledger, so it is meant for tests,
 * admin checks and scripts, not for every request.
 */
export async function verifyLedgerIntegrity() {
  const problems = [];

  // 1. Global: total debits == total credits
  const totals = await LedgerEntry.aggregate([
    { $group: { _id: '$direction', total: { $sum: '$amountPaise' } } },
  ]);
  const totalDebits = totals.find((t) => t._id === DEBIT)?.total ?? 0;
  const totalCredits = totals.find((t) => t._id === CREDIT)?.total ?? 0;
  if (totalDebits !== totalCredits) {
    problems.push(`total debits ${totalDebits} != total credits ${totalCredits}`);
  }

  // 2. Every single transaction balances
  const unbalanced = await LedgerEntry.aggregate([
    {
      $group: {
        _id: '$transactionId',
        debit: { $sum: { $cond: [{ $eq: ['$direction', DEBIT] }, '$amountPaise', 0] } },
        credit: { $sum: { $cond: [{ $eq: ['$direction', CREDIT] }, '$amountPaise', 0] } },
      },
    },
    { $match: { $expr: { $ne: ['$debit', '$credit'] } } },
    { $limit: 20 },
  ]);
  for (const row of unbalanced) {
    problems.push(`transaction ${row._id}: debits ${row.debit} != credits ${row.credit}`);
  }

  // 3. Transactions and entries agree on how many transactions exist
  const transactionCount = await LedgerTransaction.countDocuments();
  const entryGroups =
    (await LedgerEntry.aggregate([{ $group: { _id: '$transactionId' } }, { $count: 'n' }]))[0]?.n ?? 0;
  if (transactionCount !== entryGroups) {
    problems.push(`${transactionCount} ledger transactions but entries belong to ${entryGroups}`);
  }

  // 4. Every wallet balance equals what the ledger says (credits - debits)
  const nets = await LedgerEntry.aggregate([
    { $group: {
        _id: '$account',
        net: { $sum: { $cond: [{ $eq: ['$direction', CREDIT] }, '$amountPaise', { $multiply: ['$amountPaise', -1] }] } },
    } },
  ]);
  const netByAccount = new Map(nets.map((row) => [row._id, row.net]));

  let walletCount = 0;
  let userBalances = 0;
  for await (const wallet of Wallet.find().lean().cursor()) {
    walletCount += 1;
    const id = String(wallet.userId);
    const availableAccount = ACCOUNT.userAvailable(id);
    const lockedAccount = ACCOUNT.userLocked(id);
    const expectedAvailable = netByAccount.get(availableAccount) ?? 0;
    const expectedLocked = netByAccount.get(lockedAccount) ?? 0;
    netByAccount.delete(availableAccount);
    netByAccount.delete(lockedAccount);

    if (wallet.availablePaise !== expectedAvailable) {
      problems.push(`wallet ${id}: available ${wallet.availablePaise} != ledger ${expectedAvailable}`);
    }
    if (wallet.lockedPaise !== expectedLocked) {
      problems.push(`wallet ${id}: locked ${wallet.lockedPaise} != ledger ${expectedLocked}`);
    }
    if (wallet.availablePaise < 0 || wallet.lockedPaise < 0) {
      problems.push(`wallet ${id}: negative balance`);
    }
    userBalances += wallet.availablePaise + wallet.lockedPaise;
  }

  // 5. Ledger accounts with money but no wallet; and the bank mirrors all user money
  let bankNet = 0;
  for (const [account, net] of netByAccount) {
    if (account === ACCOUNT.EXTERNAL_BANK) bankNet = net;
    else if (net !== 0) problems.push(`ledger account ${account} holds ${net} but has no wallet`);
  }
  if (bankNet + userBalances !== 0) {
    problems.push(`user balances ${userBalances} do not match net bank deposits ${-bankNet}`);
  }

  return {
    ok: problems.length === 0,
    problems,
    stats: {
      ledgerTransactions: transactionCount,
      wallets: walletCount,
      totalDebitsPaise: totalDebits,
      totalCreditsPaise: totalCredits,
      userBalancesPaise: userBalances,
    },
  };
}