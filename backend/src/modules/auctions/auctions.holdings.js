import { AssetUnit } from '../assets/assetUnit.model.js';
import { UNIT_STATUS } from '../assets/assets.constants.js';
import { AppError } from '../../utils/AppError.js';

// Everything here must run inside a transaction (a session is always passed in).

const inconsistent = (message) => new AppError(500, 'AUCTION_INCONSISTENT', message);

/** Locks `quantity` of the seller's free tickets for an auction. */
export async function lockUnitsForAuction({ sellerId, instrumentId, quantity, auctionId }, session) {
  const units = await AssetUnit.find({ ownerId: sellerId, instrumentId, status: UNIT_STATUS.OWNED })
    .sort({ _id: 1 })
    .limit(quantity)
    .select('_id')
    .session(session)
    .lean();

  if (units.length < quantity) {
    throw AppError.unprocessable(
      `You have ${units.length} ticket(s) of this item available (tickets already listed are not available), but this auction needs ${quantity}`,
      'INSUFFICIENT_UNITS',
      { availableUnits: units.length, requiredUnits: quantity }
    );
  }

  // The status filter makes this safe even if something else grabs a ticket at the same moment.
  const result = await AssetUnit.updateMany(
    { _id: { $in: units.map((u) => u._id) }, ownerId: sellerId, status: UNIT_STATUS.OWNED },
    { $set: { status: UNIT_STATUS.LOCKED_AUCTION, lockedByAuctionId: auctionId } },
    { session }
  );
  if (result.modifiedCount !== quantity) {
    throw AppError.conflict('Some of your tickets were just used by another action. Please try again.', 'UNITS_UNAVAILABLE');
  }
}

/** Moves the auction's tickets to the buyer. Returns their ids. */
export async function transferAuctionUnits({ auctionId, buyerId, quantity }, session) {
  const units = await AssetUnit.find({ lockedByAuctionId: auctionId, status: UNIT_STATUS.LOCKED_AUCTION })
    .sort({ _id: 1 })
    .select('_id')
    .session(session)
    .lean();
  if (units.length !== quantity) {
    throw inconsistent(`Auction ${auctionId} holds ${units.length} tickets but should hold ${quantity}`);
  }

  const ids = units.map((u) => u._id);
  const result = await AssetUnit.updateMany(
    { _id: { $in: ids }, lockedByAuctionId: auctionId, status: UNIT_STATUS.LOCKED_AUCTION },
    { $set: { ownerId: buyerId, status: UNIT_STATUS.OWNED, lockedByAuctionId: null } },
    { session }
  );
  if (result.modifiedCount !== quantity) throw inconsistent(`Could not transfer the tickets of auction ${auctionId}`);
  return ids;
}

/** Gives the tickets back to the seller (cancelled or expired auction). */
export async function releaseAuctionUnits({ auctionId, quantity }, session) {
  const result = await AssetUnit.updateMany(
    { lockedByAuctionId: auctionId, status: UNIT_STATUS.LOCKED_AUCTION },
    { $set: { status: UNIT_STATUS.OWNED, lockedByAuctionId: null } },
    { session }
  );
  if (result.modifiedCount !== quantity) {
    throw inconsistent(`Auction ${auctionId} should hold ${quantity} tickets but held ${result.modifiedCount}`);
  }
}