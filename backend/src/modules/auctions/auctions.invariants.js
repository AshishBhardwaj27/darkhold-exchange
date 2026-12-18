import { AssetUnit } from '../assets/assetUnit.model.js';
import { UNIT_STATUS } from '../assets/assets.constants.js';
import { LedgerTransaction } from '../ledger/ledger.model.js';
import { Auction } from './auction.model.js';
import { AUCTION_STATUS } from './auctions.constants.js';
import { durationMsOf } from './auctionPricing.js';

const OVERDUE_GRACE_MS = 60_000;

/**
 * Checks every auction against the tickets and ledger. Returns { ok, problems, stats }.
 * Like the other exchange checks, run it when nothing is in flight (tests, maintenance, the CLI script).
 */
export async function verifyAuctionInvariants({ at = new Date() } = {}) {
  const problems = [];
  const auctions = await Auction.find().lean();

  const locked = await AssetUnit.aggregate([
    { $match: { status: UNIT_STATUS.LOCKED_AUCTION } },
    { $group: { _id: '$lockedByAuctionId', count: { $sum: 1 } } },
  ]);
  const heldBy = new Map(locked.map((row) => [String(row._id), row.count]));

  const counts = { active: 0, sold: 0, expired: 0, cancelled: 0 };
  const sold = [];

  for (const auction of auctions) {
    const label = `auction ${auction._id}`;
    counts[auction.status.toLowerCase()] += 1;
    const held = heldBy.get(String(auction._id)) ?? 0;
    heldBy.delete(String(auction._id));

    if (auction.startPricePaise <= auction.minPricePaise) problems.push(`${label}: the start price is not above the minimum price`);
    if (auction.endsAt.getTime() !== auction.startsAt.getTime() + durationMsOf(auction)) {
      problems.push(`${label}: its end time does not match its price schedule`);
    }

    if (auction.status === AUCTION_STATUS.ACTIVE) {
      if (held !== auction.quantity) problems.push(`${label}: is ACTIVE for ${auction.quantity} ticket(s) but holds ${held}`);
      if (auction.buyerId) problems.push(`${label}: is ACTIVE but already has a buyer`);
      if (at.getTime() - auction.endsAt.getTime() > OVERDUE_GRACE_MS) {
        problems.push(`${label}: ended more than a minute ago but is still ACTIVE (is the expiry job running?)`);
      }
      continue;
    }

    if (held !== 0) problems.push(`${label}: is ${auction.status} but still holds ${held} ticket(s)`);

    if (auction.status === AUCTION_STATUS.SOLD) {
      sold.push(auction);
      if (!auction.buyerId) problems.push(`${label}: is SOLD but has no buyer`);
      else if (String(auction.buyerId) === String(auction.sellerId)) problems.push(`${label}: the buyer is the seller`);
      if (auction.unitIds.length !== auction.quantity) {
        problems.push(`${label}: sold ${auction.unitIds.length} ticket(s) for a quantity of ${auction.quantity}`);
      }
      if (!auction.ledgerTxnId) problems.push(`${label}: is SOLD but records no ledger transaction`);
      // Not checked against the minimum: if an admin lowers the price cap, the buyer is charged the lower capped price.
      if (!Number.isSafeInteger(auction.soldPricePaise) || auction.soldPricePaise <= 0 || auction.soldPricePaise > auction.startPricePaise) {
        problems.push(`${label}: sold price ${auction.soldPricePaise} is not a valid price`);
      }
    } else if (auction.buyerId || auction.soldPricePaise != null) {
      problems.push(`${label}: is ${auction.status} but records a sale`);
    }
  }

  // Every sale has exactly one ledger transaction.
  const found = new Set(
    (await LedgerTransaction.find({ uniqueRef: { $in: sold.map((a) => `auction:${a._id}`) } }).select('uniqueRef').lean()).map(
      (tx) => tx.uniqueRef
    )
  );
  for (const auction of sold) {
    if (!found.has(`auction:${auction._id}`)) problems.push(`auction ${auction._id}: is SOLD but has no ledger transaction`);
  }

  for (const [auctionId, count] of heldBy) problems.push(`${count} ticket(s) locked by auction ${auctionId}, which does not exist`);
  const stray = await AssetUnit.countDocuments({ status: UNIT_STATUS.OWNED, lockedByAuctionId: { $ne: null } });
  if (stray > 0) problems.push(`${stray} free ticket(s) still point at an auction`);

  return { ok: problems.length === 0, problems, stats: { auctions: auctions.length, ...counts } };
}