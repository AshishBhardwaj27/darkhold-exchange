import { Wallet } from '../../src/modules/wallet/wallet.model.js';
import { ensureWallet } from '../../src/modules/wallet/wallet.service.js';
import { postTransfers } from '../../src/modules/ledger/ledger.service.js';
import { ACCOUNT } from '../../src/modules/ledger/accounts.js';
import { TX_TYPE } from '../../src/modules/ledger/ledger.constants.js';
import { runInTransaction } from '../../src/utils/transaction.js';
import { createUserDirect } from './auth.js';

let counter = 0;

/** Credits a user straight through the ledger (no HTTP). Creates the wallet if needed. */
export async function fundUser(userId, amountPaise) {
  counter += 1;
  await runInTransaction(async (session) => {
    await ensureWallet(userId, session);
    await postTransfers(
      {
        type: TX_TYPE.DEPOSIT,
        uniqueRef: `test-fund:${userId}:${counter}`,
        transfers: [{ from: ACCOUNT.EXTERNAL_BANK, to: ACCOUNT.userAvailable(userId), amountPaise }],
      },
      session
    );
  });
}

/** A user in the database with a wallet holding `amountPaise` (0 = empty wallet). */
export async function createFundedUser(amountPaise = 0) {
  const user = await createUserDirect();
  if (amountPaise > 0) await fundUser(String(user._id), amountPaise);
  else await Wallet.create({ userId: user._id });
  return user;
}

export async function balancesOf(userOrId) {
  const userId = userOrId._id ?? userOrId;
  const wallet = await Wallet.findOne({ userId }).lean();
  return { available: wallet.availablePaise, locked: wallet.lockedPaise };
}