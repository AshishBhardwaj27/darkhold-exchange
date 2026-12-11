import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { connectTestDb, clearDb, disconnectTestDb } from '../helpers/db.js';
import { createFundedUser, balancesOf } from '../helpers/wallet.js';
import { runInTransaction } from '../../src/utils/transaction.js';
import { postTransfers } from '../../src/modules/ledger/ledger.service.js';
import { verifyLedgerIntegrity } from '../../src/modules/ledger/ledger.integrity.js';
import { ACCOUNT } from '../../src/modules/ledger/accounts.js';
import { TX_TYPE } from '../../src/modules/ledger/ledger.constants.js';
import { LedgerTransaction, LedgerEntry } from '../../src/modules/ledger/ledger.model.js';
import { Wallet } from '../../src/modules/wallet/wallet.model.js';
import { reserveFunds, releaseFunds, settleTrade } from '../../src/modules/wallet/wallet.service.js';

beforeAll(connectTestDb);
beforeEach(clearDb);
afterAll(disconnectTestDb);

const inTx = (work) => runInTransaction(work);
const id = (user) => String(user._id);

async function expectIntegrity() {
  const report = await verifyLedgerIntegrity();
  expect(report.problems).toEqual([]);
  expect(report.ok).toBe(true);
}

describe('posting to the ledger', () => {
  it('a deposit writes one debit and one credit and updates the wallet', async () => {
    const alice = await createFundedUser(50_000);

    expect(await balancesOf(alice)).toEqual({ available: 50_000, locked: 0 });

    const entries = await LedgerEntry.find().lean();
    expect(entries).toHaveLength(2);
    expect(entries.find((e) => e.direction === 'DEBIT').account).toBe(ACCOUNT.EXTERNAL_BANK);
    expect(entries.find((e) => e.direction === 'CREDIT').account).toBe(ACCOUNT.userAvailable(id(alice)));
    await expectIntegrity();
  });

  it('reserve moves money from available to locked, and release moves it back', async () => {
    const alice = await createFundedUser(50_000);

    await inTx((s) => reserveFunds({ userId: id(alice), amountPaise: 20_000, ref: 'order-1' }, s));
    expect(await balancesOf(alice)).toEqual({ available: 30_000, locked: 20_000 });

    await inTx((s) => releaseFunds({ userId: id(alice), amountPaise: 5_000, ref: 'order-1' }, s));
    expect(await balancesOf(alice)).toEqual({ available: 35_000, locked: 15_000 });
    await expectIntegrity();
  });

  it('insufficient funds fails and leaves no trace', async () => {
    const alice = await createFundedUser(10_000);

    await expect(
      inTx((s) => reserveFunds({ userId: id(alice), amountPaise: 20_000, ref: 'too-big' }, s))
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_FUNDS' });

    expect(await balancesOf(alice)).toEqual({ available: 10_000, locked: 0 });
    expect(await LedgerTransaction.countDocuments()).toBe(1); // only the funding deposit
    await expectIntegrity();
  });

  it('is all-or-nothing across several transfers and several wallets', async () => {
    const alice = await createFundedUser(10_000);
    const bob = await createFundedUser(0);
    const carol = await createFundedUser(0); // has nothing to give

    await expect(
      inTx((s) =>
        postTransfers(
          {
            type: TX_TYPE.TRADE_SETTLEMENT,
            uniqueRef: 'atomic-test',
            transfers: [
              { from: ACCOUNT.userAvailable(id(alice)), to: ACCOUNT.userAvailable(id(bob)), amountPaise: 5_000 },
              { from: ACCOUNT.userAvailable(id(carol)), to: ACCOUNT.userLocked(id(alice)), amountPaise: 1_000 },
            ],
          },
          s
        )
      )
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_FUNDS' });

    expect(await balancesOf(alice)).toEqual({ available: 10_000, locked: 0 });
    expect(await balancesOf(bob)).toEqual({ available: 0, locked: 0 });
    expect(await balancesOf(carol)).toEqual({ available: 0, locked: 0 });
    expect(await LedgerTransaction.countDocuments()).toBe(1);
    await expectIntegrity();
  });

  it('refuses to process the same uniqueRef twice', async () => {
    const alice = await createFundedUser(50_000);
    const reserve = () => inTx((s) => reserveFunds({ userId: id(alice), amountPaise: 10_000, ref: 'dup' }, s));

    await reserve();
    await expect(reserve()).rejects.toMatchObject({ code: 'DUPLICATE_LEDGER_TRANSACTION' });

    expect(await balancesOf(alice)).toEqual({ available: 40_000, locked: 10_000 });
    await expectIntegrity();
  });

  it.each([
    ['a zero amount', [{ from: ACCOUNT.EXTERNAL_BANK, to: 'USER:aaaaaaaaaaaaaaaaaaaaaaaa:AVAILABLE', amountPaise: 0 }]],
    ['a negative amount', [{ from: ACCOUNT.EXTERNAL_BANK, to: 'USER:aaaaaaaaaaaaaaaaaaaaaaaa:AVAILABLE', amountPaise: -5 }]],
    ['a fractional amount', [{ from: ACCOUNT.EXTERNAL_BANK, to: 'USER:aaaaaaaaaaaaaaaaaaaaaaaa:AVAILABLE', amountPaise: 1.5 }]],
    ['a string amount', [{ from: ACCOUNT.EXTERNAL_BANK, to: 'USER:aaaaaaaaaaaaaaaaaaaaaaaa:AVAILABLE', amountPaise: '5' }]],
    ['identical accounts', [{ from: ACCOUNT.EXTERNAL_BANK, to: ACCOUNT.EXTERNAL_BANK, amountPaise: 5 }]],
    ['an unknown account', [{ from: ACCOUNT.EXTERNAL_BANK, to: 'MERCHANT:1', amountPaise: 5 }]],
    ['no transfers', []],
  ])('rejects %s before touching the database', async (_name, transfers) => {
    await expect(
      inTx((s) => postTransfers({ type: TX_TYPE.DEPOSIT, uniqueRef: 'bad', transfers }, s))
    ).rejects.toMatchObject({ code: 'INVALID_LEDGER_TRANSFER' });
    expect(await LedgerTransaction.countDocuments()).toBe(0);
  });

  it('refuses to run without a transaction session', async () => {
    await expect(
      postTransfers({
        type: TX_TYPE.DEPOSIT,
        uniqueRef: 'no-session',
        transfers: [{ from: ACCOUNT.EXTERNAL_BANK, to: ACCOUNT.userAvailable('a'.repeat(24)), amountPaise: 5 }],
      })
    ).rejects.toMatchObject({ code: 'INVALID_LEDGER_TRANSFER' });
  });

  it('reports a missing wallet clearly', async () => {
    const ghost = 'b'.repeat(24);
    await expect(
      inTx((s) =>
        postTransfers(
          {
            type: TX_TYPE.DEPOSIT,
            uniqueRef: 'ghost',
            transfers: [{ from: ACCOUNT.EXTERNAL_BANK, to: ACCOUNT.userAvailable(ghost), amountPaise: 100 }],
          },
          s
        )
      )
    ).rejects.toMatchObject({ code: 'WALLET_NOT_FOUND' });
  });
});

describe('trade settlement', () => {
  it('pays the seller and refunds the buyer the price improvement, in one ledger transaction', async () => {
    const buyer = await createFundedUser(100_000);
    const seller = await createFundedUser(0);

    // Limit buy reserved ₹1,000; it traded for ₹900, so ₹100 comes back.
    await inTx((s) => reserveFunds({ userId: id(buyer), amountPaise: 100_000, ref: 'buy-order-1' }, s));
    await inTx((s) =>
      settleTrade(
        { tradeId: 'trade-1', buyerId: id(buyer), sellerId: id(seller), paymentPaise: 90_000, refundToBuyerPaise: 10_000 },
        s
      )
    );

    expect(await balancesOf(buyer)).toEqual({ available: 10_000, locked: 0 });
    expect(await balancesOf(seller)).toEqual({ available: 90_000, locked: 0 });
    expect(await LedgerTransaction.countDocuments({ type: TX_TYPE.TRADE_SETTLEMENT })).toBe(1);
    await expectIntegrity();
  });

  it('settling the same trade twice is rejected and moves no money', async () => {
    const buyer = await createFundedUser(100_000);
    const seller = await createFundedUser(0);
    await inTx((s) => reserveFunds({ userId: id(buyer), amountPaise: 100_000, ref: 'buy-order-2' }, s));

    const settle = () =>
      inTx((s) =>
        settleTrade({ tradeId: 'trade-2', buyerId: id(buyer), sellerId: id(seller), paymentPaise: 40_000 }, s)
      );

    await settle();
    await expect(settle()).rejects.toMatchObject({ code: 'DUPLICATE_LEDGER_TRANSACTION' });

    expect(await balancesOf(seller)).toEqual({ available: 40_000, locked: 0 });
    expect(await balancesOf(buyer)).toEqual({ available: 0, locked: 60_000 });
    await expectIntegrity();
  });

  it('cannot settle more than the buyer has locked', async () => {
    const buyer = await createFundedUser(100_000);
    const seller = await createFundedUser(0);
    await inTx((s) => reserveFunds({ userId: id(buyer), amountPaise: 10_000, ref: 'small-reserve' }, s));

    await expect(
      inTx((s) =>
        settleTrade({ tradeId: 'trade-3', buyerId: id(buyer), sellerId: id(seller), paymentPaise: 20_000 }, s)
      )
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_FUNDS' });
    expect(await balancesOf(seller)).toEqual({ available: 0, locked: 0 });
  });
});

describe('the integrity checker', () => {
  it('passes on an empty database', async () => {
    await expectIntegrity();
  });

  it('detects a tampered ledger entry', async () => {
    await createFundedUser(50_000);
    await LedgerEntry.collection.updateOne({ direction: 'CREDIT' }, { $inc: { amountPaise: 1 } });

    const report = await verifyLedgerIntegrity();
    expect(report.ok).toBe(false);
    expect(report.problems.join(' ')).toMatch(/debits .* != (total )?credits/);
  });

  it('detects a wallet balance that disagrees with the ledger', async () => {
    const alice = await createFundedUser(50_000);
    await Wallet.collection.updateOne({ userId: alice._id }, { $inc: { availablePaise: 5 } });

    const report = await verifyLedgerIntegrity();
    expect(report.ok).toBe(false);
    expect(report.problems.join(' ')).toMatch(/available/);
  });
});