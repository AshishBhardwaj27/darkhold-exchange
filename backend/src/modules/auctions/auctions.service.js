import { logger } from '../../config/logger.js'; // 13b
import { AppError } from '../../utils/AppError.js';
import { mulPaise } from '../../utils/money.js';
import { runInTransaction } from '../../utils/transaction.js';
import { auctionQueue } from '../../utils/keyedQueue.js';
import { INSTRUMENT_STATUS } from '../assets/assets.constants.js';
import { getPricingContext } from '../assets/catalog.service.js';
import { runIdempotent } from '../idempotency/idempotency.service.js';
import { recordAudit } from '../audit/audit.service.js';
import { emitSafely, EVENTS } from '../websocket/eventBus.js'; // 13b
import { settleAuctionSale } from '../wallet/wallet.service.js';
import { Auction } from './auction.model.js';
import { AUCTION_STATUS } from './auctions.constants.js';
import { durationMsOf, isExpiredAt, priceAt, validateAuctionTerms } from './auctionPricing.js';
import { lockUnitsForAuction, transferAuctionUnits, releaseAuctionUnits } from './auctions.holdings.js';
import { auctionTerms, instrumentsById, toPublicAuction } from './auctions.view.js';

const assertMarketOpen = (instrument) => {
  if (instrument.status === INSTRUMENT_STATUS.HALTED) {
    throw AppError.conflict('Trading in this market is paused at the moment', 'MARKET_HALTED');
  }
};

/** The error for an auction that can no longer be bought. */
function closedError(status) {
  if (status === AUCTION_STATUS.SOLD) return AppError.conflict('This auction has already been sold', 'AUCTION_ALREADY_SOLD');
  if (status === AUCTION_STATUS.CANCELLED) return AppError.conflict('The seller cancelled this auction', 'AUCTION_CANCELLED');
  return AppError.conflict('This auction has ended and was not sold', 'AUCTION_EXPIRED');
}

const now = () => new Date();

// 13b: tell the world, only AFTER the database transaction committed. Never throws, never delays the response.
async function announceClosed({ reason, auction, buyerId = null, purchase = null, byAdmin = false }) {
  try {
    const instruments = await instrumentsById([auction]);
    emitSafely(EVENTS.AUCTION_CLOSED, {
      reason,
      byAdmin,
      sellerId: String(auction.sellerId), // private: the websocket module uses these for notifications only
      buyerId: buyerId === null ? null : String(buyerId),
      purchase,
      auction: toPublicAuction(auction, { instrument: instruments.get(String(auction.instrumentId)) }),
    });
  } catch (err) {
    logger.error({ err }, 'Could not announce a closed auction');
  }
}

// ---------------------------------------------------------------- create

export async function createAuction({ userId, body, idempotency, context }) {
  const outcome = await runIdempotent({ userId, ...idempotency }, async (session) => {
    const { instrument, pricing } = await getPricingContext(body.instrumentId, session);
    assertMarketOpen(instrument);

    const problems = validateAuctionTerms(body, {
      tickSizePaise: pricing.tickSizePaise,
      minPricePaise: pricing.minPricePaise,
      maxPricePaise: pricing.maxResalePricePaise,
    });
    if (problems.length > 0) throw AppError.unprocessable(problems[0].message, problems[0].code, { problems });

    const startsAt = now();
    const endsAt = new Date(startsAt.getTime() + durationMsOf(body));
    const [auction] = await Auction.create(
      [
        {
          sellerId: userId,
          instrumentId: instrument._id,
          quantity: body.quantity,
          startPricePaise: body.startPricePaise,
          minPricePaise: body.minPricePaise,
          decrementPaise: body.decrementPaise,
          intervalSeconds: body.intervalSeconds,
          startsAt,
          endsAt,
        },
      ],
      { session }
    );

    await lockUnitsForAuction(
      { sellerId: userId, instrumentId: instrument._id, quantity: body.quantity, auctionId: auction._id },
      session
    );
    await recordAudit(
      {
        actorId: userId,
        action: 'AUCTION_CREATED',
        entityType: 'Auction',
        entityId: auction._id,
        meta: { instrumentId: String(instrument._id), quantity: body.quantity, startPricePaise: body.startPricePaise, minPricePaise: body.minPricePaise },
        ...context,
      },
      session
    );

    return {
      status: 201,
      body: { auction: toPublicAuction(auction.toObject(), { instrument, nowMs: startsAt.getTime() }), serverTime: startsAt.toISOString() },
    };
  });

  if (!outcome.replayed) emitSafely(EVENTS.AUCTION_CREATED, { auction: outcome.body.auction }); // 13b
  return outcome;
}

// ---------------------------------------------------------------- expire (used by accept and by the sweeper)

/** Closes the auction if (and only if) it is still active and past its end. Safe to call many times, from anywhere. */
async function closeIfOverdue(auctionId) {
  const at = now();
  const closed = await runInTransaction(async (session) => {
    const claimed = await Auction.findOneAndUpdate(
      { _id: auctionId, status: AUCTION_STATUS.ACTIVE, endsAt: { $lte: at } },
      { $set: { status: AUCTION_STATUS.EXPIRED, closedAt: at } },
      { session, returnDocument: 'after' } // 13b: the updated document, for the announcement
    ).lean();
    if (!claimed) return null; // not due, or someone else closed it first

    await releaseAuctionUnits({ auctionId, quantity: claimed.quantity }, session);
    await recordAudit(
      { actorId: null, action: 'AUCTION_EXPIRED', entityType: 'Auction', entityId: auctionId, meta: { quantity: claimed.quantity } },
      session
    );
    return claimed;
  });

  if (!closed) return false;
  void announceClosed({ reason: AUCTION_STATUS.EXPIRED, auction: closed }); // 13b
  return true;
}

/** Queued version for the sweeper. (Never call this from inside the auction's own queue: it would wait for itself.) */
export function expireAuction(auctionId) {
  return auctionQueue.run(String(auctionId), () => closeIfOverdue(auctionId));
}

// ---------------------------------------------------------------- accept

export function acceptAuction({ userId, auctionId, idempotency, context }) {
  return auctionQueue.run(String(auctionId), async () => {
    // An overdue auction that the sweeper has not reached yet is closed here, then refused.
    if (await closeIfOverdue(auctionId)) throw closedError(AUCTION_STATUS.EXPIRED);

    const outcome = await runIdempotent({ userId, ...idempotency }, async (session) => {
      const nowMs = Date.now();
      const auction = await Auction.findById(auctionId).session(session).lean();
      if (!auction) throw AppError.notFound('Auction not found', 'AUCTION_NOT_FOUND');
      if (auction.status !== AUCTION_STATUS.ACTIVE) throw closedError(auction.status);
      if (String(auction.sellerId) === String(userId)) {
        throw AppError.unprocessable('You cannot buy your own auction', 'SELF_PURCHASE');
      }

      const { instrument, pricing } = await getPricingContext(auction.instrumentId, session);
      assertMarketOpen(instrument);

      const terms = auctionTerms(auction);
      const startsAtMs = auction.startsAt.getTime();
      if (isExpiredAt(terms, startsAtMs, nowMs)) throw closedError(AUCTION_STATUS.EXPIRED);

      // The price only ever falls, so the buyer never pays more than they saw. The market's price cap still applies.
      const pricePaise = Math.min(priceAt(terms, startsAtMs, nowMs), pricing.maxResalePricePaise);
      const totalPaise = mulPaise(pricePaise, auction.quantity);

      // The conditional update is the claim: only one request can move ACTIVE to SOLD.
      const claimed = await Auction.updateOne(
        { _id: auction._id, status: AUCTION_STATUS.ACTIVE },
        { $set: { status: AUCTION_STATUS.SOLD, buyerId: userId, soldPricePaise: pricePaise, closedAt: new Date(nowMs) } },
        { session }
      );
      if (claimed.matchedCount !== 1) throw closedError(AUCTION_STATUS.SOLD);

      const ledgerTransaction = await settleAuctionSale(
        { auctionId: auction._id, buyerId: userId, sellerId: String(auction.sellerId), amountPaise: totalPaise },
        session
      );
      const unitIds = await transferAuctionUnits({ auctionId: auction._id, buyerId: userId, quantity: auction.quantity }, session);
      await Auction.updateOne({ _id: auction._id }, { $set: { unitIds, ledgerTxnId: ledgerTransaction._id } }, { session });

      await recordAudit(
        {
          actorId: userId,
          action: 'AUCTION_SOLD',
          entityType: 'Auction',
          entityId: auction._id,
          meta: { pricePaise, quantity: auction.quantity, totalPaise, sellerId: String(auction.sellerId) },
          ...context,
        },
        session
      );

      const sold = await Auction.findById(auction._id).session(session).lean();
      const purchase = { pricePaise, quantity: auction.quantity, totalPaise };
      return {
        status: 201,
        body: { auction: toPublicAuction(sold, { instrument, nowMs }), purchase, serverTime: new Date(nowMs).toISOString() },
        // 13b: extra keys are not saved with the idempotency record and are never sent to the client
        sold,
        purchase,
      };
    });

    if (!outcome.replayed) void announceClosed({ reason: AUCTION_STATUS.SOLD, auction: outcome.sold, buyerId: userId, purchase: outcome.purchase }); // 13b
    return outcome;
  });
}

// ---------------------------------------------------------------- cancel

/** The seller (or an admin) cancels an active auction. Cancelling twice is harmless. */
export async function cancelAuction({ userId, auctionId, isAdmin = false, context }) {
  const { body, closed } = await auctionQueue.run(String(auctionId), () =>
    runInTransaction(async (session) => {
      const auction = await Auction.findById(auctionId).session(session).lean();
      // Someone else's auction looks exactly like a missing one.
      if (!auction || (!isAdmin && String(auction.sellerId) !== String(userId))) {
        throw AppError.notFound('Auction not found', 'AUCTION_NOT_FOUND');
      }
      if (auction.status === AUCTION_STATUS.CANCELLED) {
        return { body: { auction: toPublicAuction(auction), serverTime: now().toISOString() }, closed: null };
      }
      if (auction.status !== AUCTION_STATUS.ACTIVE) {
        throw AppError.conflict(`This auction is already ${auction.status.toLowerCase()} and cannot be cancelled`, 'AUCTION_NOT_CANCELLABLE');
      }

      const closedAt = now();
      const claimed = await Auction.updateOne(
        { _id: auction._id, status: AUCTION_STATUS.ACTIVE },
        { $set: { status: AUCTION_STATUS.CANCELLED, cancelledBy: userId, closedAt } },
        { session }
      );
      if (claimed.matchedCount !== 1) {
        throw AppError.conflict('This auction can no longer be cancelled', 'AUCTION_NOT_CANCELLABLE');
      }
      await releaseAuctionUnits({ auctionId: auction._id, quantity: auction.quantity }, session);
      await recordAudit(
        {
          actorId: userId,
          action: 'AUCTION_CANCELLED',
          entityType: 'Auction',
          entityId: auction._id,
          meta: { byAdmin: isAdmin },
          ...context,
        },
        session
      );

      const after = await Auction.findById(auction._id).session(session).lean();
      return {
        body: { auction: toPublicAuction(after, { nowMs: closedAt.getTime() }), serverTime: closedAt.toISOString() },
        closed: after,
      };
    })
  );

  if (closed) void announceClosed({ reason: AUCTION_STATUS.CANCELLED, auction: closed, byAdmin: isAdmin }); // 13b
  return body;
}

// ---------------------------------------------------------------- read

async function pageOf(rows, limit, roleOf) {
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const instruments = await instrumentsById(items);
  const nowMs = Date.now();
  return {
    items: items.map((row) => ({
      ...toPublicAuction(row, { instrument: instruments.get(String(row.instrumentId)), nowMs }),
      ...(roleOf && { role: roleOf(row) }),
    })),
    nextCursor: hasMore ? String(items[items.length - 1]._id) : null,
    serverTime: new Date(nowMs).toISOString(),
  };
}

export async function listAuctions({ status, instrumentId, limit, cursor }) {
  const filter = { status };
  if (instrumentId) filter.instrumentId = instrumentId;
  if (cursor) filter._id = { $lt: cursor };
  return pageOf(await Auction.find(filter).sort({ _id: -1 }).limit(limit + 1).lean(), limit);
}

export async function listMyAuctions(userId, { role, status, limit, cursor }) {
  const filter = {};
  if (role === 'seller') filter.sellerId = userId;
  else if (role === 'buyer') filter.buyerId = userId;
  else filter.$or = [{ sellerId: userId }, { buyerId: userId }];
  if (status) filter.status = status;
  if (cursor) filter._id = { $lt: cursor };

  const rows = await Auction.find(filter).sort({ _id: -1 }).limit(limit + 1).lean();
  return pageOf(rows, limit, (row) => (String(row.sellerId) === String(userId) ? 'SELLER' : 'BUYER'));
}

export async function getAuction(auctionId) {
  const auction = await Auction.findById(auctionId).lean();
  if (!auction) throw AppError.notFound('Auction not found', 'AUCTION_NOT_FOUND');
  const instruments = await instrumentsById([auction]);
  const nowMs = Date.now();
  return {
    auction: toPublicAuction(auction, { instrument: instruments.get(String(auction.instrumentId)), nowMs }),
    serverTime: new Date(nowMs).toISOString(),
  };
}