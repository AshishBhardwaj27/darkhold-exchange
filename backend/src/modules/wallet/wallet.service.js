import { Wallet } from './wallet.model.js';
import { LedgerEntry, LedgerTransaction } from '../ledger/ledger.model.js';
import { postTransfers } from '../ledger/ledger.service.js';
import { ACCOUNT } from '../ledger/accounts.js';
import { TX_TYPE } from '../ledger/ledger.constants.js';
import { runIdempotent } from '../idempotency/idempotency.service.js';
import { recordAudit } from '../audit/audit.service.js';

export function toPublicWallet(wallet) {
  return {
    availablePaise: wallet.availablePaise,
    lockedPaise: wallet.lockedPaise,
    totalPaise: wallet.availablePaise + wallet.lockedPaise,
    updatedAt: wallet.updatedAt,
  };
}

/** Used at registration (inside the registration transaction). */
export async function createWallet(userId, session) {
  await Wallet.create([{ userId }], { session });
}

/** Creates a zero wallet if missing (users created before wallets existed). */
export async function ensureWallet(userId, session) {
  await Wallet.updateOne(
    { userId },
    { $setOnInsert: { availablePaise: 0, lockedPaise: 0 } },
    { upsert: true, session }
  );
}

export async function getWallet(userId) {
  let wallet = await Wallet.findOne({ userId }).lean();
  if (!wallet) {
    try {
      await ensureWallet(userId);
    } catch (err) {
      if (err?.code !== 11000) throw err; // another request created it first: fine
    }
    wallet = await Wallet.findOne({ userId }).lean();
  }
  return toPublicWallet(wallet);
}

async function moveMoney({ userId, amountPaise, idempotency, context, type, from, to, auditAction, description }) {
  return runIdempotent({ userId, ...idempotency }, async (session) => {
    await ensureWallet(userId, session);

    const ledgerTransaction = await postTransfers(
      {
        type,
        uniqueRef: `${type.toLowerCase()}:${userId}:${idempotency.key}`,
        transfers: [{ from, to, amountPaise }],
        actorId: userId,
        description,
      },
      session
    );

    await recordAudit(
      {
        actorId: userId,
        action: auditAction,
        entityType: 'LedgerTransaction',
        entityId: ledgerTransaction._id,
        meta: { amountPaise },
        ...context,
      },
      session
    );

    const wallet = await Wallet.findOne({ userId }).session(session).lean();
    return {
      status: 201,
      body: {
        wallet: toPublicWallet(wallet),
        transaction: {
          id: String(ledgerTransaction._id),
          type,
          amountPaise,
          createdAt: ledgerTransaction.createdAt,
        },
      },
    };
  });
}

export function deposit({ userId, amountPaise, idempotency, context }) {
  return moveMoney({
    userId, amountPaise, idempotency, context,
    type: TX_TYPE.DEPOSIT,
    from: ACCOUNT.EXTERNAL_BANK,
    to: ACCOUNT.userAvailable(userId),
    auditAction: 'WALLET_DEPOSIT',
    description: 'Simulated deposit',
  });
}

export function withdraw({ userId, amountPaise, idempotency, context }) {
  return moveMoney({
    userId, amountPaise, idempotency, context,
    type: TX_TYPE.WITHDRAWAL,
    from: ACCOUNT.userAvailable(userId),
    to: ACCOUNT.EXTERNAL_BANK,
    auditAction: 'WALLET_WITHDRAWAL',
    description: 'Simulated withdrawal',
  });
}

/** Newest first, cursor-paginated. Only ever reads the caller's own accounts. */
export async function listTransactions(userId, { limit, cursor }) {
  const filter = { account: { $in: [ACCOUNT.userAvailable(userId), ACCOUNT.userLocked(userId)] } };
  if (cursor) filter._id = { $lt: cursor };

  const rows = await LedgerEntry.find(filter)
    .sort({ _id: -1 })
    .limit(limit + 1)
    .lean();
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;

  const ids = [...new Set(page.map((row) => String(row.transactionId)))];
  const transactions = await LedgerTransaction.find({ _id: { $in: ids } })
    .select('type description')
    .lean();
  const byId = new Map(transactions.map((tx) => [String(tx._id), tx]));

  return {
    items: page.map((row) => {
      const tx = byId.get(String(row.transactionId));
      return {
        id: String(row._id),
        transactionId: String(row.transactionId),
        type: tx?.type ?? null,
        description: tx?.description ?? '',
        bucket: row.account.endsWith(':LOCKED') ? 'LOCKED' : 'AVAILABLE',
        direction: row.direction,
        amountPaise: row.amountPaise,
        // + means this balance went up, - means it went down
        deltaPaise: row.direction === 'CREDIT' ? row.amountPaise : -row.amountPaise,
        createdAt: row.createdAt,
      };
    }),
    nextCursor: hasMore ? String(page[page.length - 1]._id) : null,
  };
}

// ---- Building blocks for the order flow (wired up in Milestone 5). Need a session. ----

/** Move money from available to locked for an open buy order. */
export function reserveFunds({ userId, amountPaise, ref, description = 'Funds reserved for order' }, session) {
  return postTransfers(
    {
      type: TX_TYPE.RESERVE,
      uniqueRef: `reserve:${ref}`,
      transfers: [{ from: ACCOUNT.userAvailable(userId), to: ACCOUNT.userLocked(userId), amountPaise }],
      actorId: userId,
      description,
    },
    session
  );
}

/** Give reserved money back (cancelled order, unused reserve). */
export function releaseFunds({ userId, amountPaise, ref, description = 'Reserved funds released' }, session) {
  return postTransfers(
    {
      type: TX_TYPE.RELEASE,
      uniqueRef: `release:${ref}`,
      transfers: [{ from: ACCOUNT.userLocked(userId), to: ACCOUNT.userAvailable(userId), amountPaise }],
      actorId: userId,
      description,
    },
    session
  );
}

/**
 * One trade's money, as ONE ledger transaction: buyer's locked money pays the seller,
 * and any price improvement goes back to the buyer. `settle:<tradeId>` makes a second
 * settlement of the same trade impossible.
 */
export function settleTrade({ tradeId, buyerId, sellerId, paymentPaise, refundToBuyerPaise = 0 }, session) {
  const transfers = [
    { from: ACCOUNT.userLocked(buyerId), to: ACCOUNT.userAvailable(sellerId), amountPaise: paymentPaise },
  ];
  if (refundToBuyerPaise > 0) {
    transfers.push({
      from: ACCOUNT.userLocked(buyerId),
      to: ACCOUNT.userAvailable(buyerId),
      amountPaise: refundToBuyerPaise,
    });
  }
  return postTransfers(
    {
      type: TX_TYPE.TRADE_SETTLEMENT,
      uniqueRef: `settle:${tradeId}`,
      transfers,
      description: `Settlement of trade ${tradeId}`,
    },
    session
  );
}

/** An auction sale: the buyer's available money pays the seller directly (nothing is reserved first). */
export function settleAuctionSale({ auctionId, buyerId, sellerId, amountPaise }, session) {
  return postTransfers(
    {
      type: TX_TYPE.AUCTION_SALE,
      uniqueRef: `auction:${auctionId}`, // a second settlement of the same auction is impossible
      transfers: [{ from: ACCOUNT.userAvailable(buyerId), to: ACCOUNT.userAvailable(sellerId), amountPaise }],
      actorId: buyerId,
      description: `Purchase from auction ${auctionId}`,
    },
    session
  );
}