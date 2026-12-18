import { Instrument } from '../assets/instrument.model.js';
import { AUCTION_STATUS } from './auctions.constants.js';
import { nextDropAtMs, priceAt } from './auctionPricing.js';

export const auctionTerms = (auction) => ({
  startPricePaise: auction.startPricePaise,
  minPricePaise: auction.minPricePaise,
  decrementPaise: auction.decrementPaise,
  intervalSeconds: auction.intervalSeconds,
});

/**
 * The shape the API shows to anyone: no user ids. The current price is computed from the terms and the clock,
 * never stored. (If an admin lowers the price cap mid-auction, the buyer is charged the lower capped price.)
 */
export function toPublicAuction(auction, { instrument, nowMs = Date.now() } = {}) {
  const active = auction.status === AUCTION_STATUS.ACTIVE;
  const terms = auctionTerms(auction);
  const startsAtMs = new Date(auction.startsAt).getTime();
  const nextDrop = active ? nextDropAtMs(terms, startsAtMs, nowMs) : null;

  return {
    id: String(auction._id),
    instrumentId: String(auction.instrumentId),
    instrument: instrument ? { id: String(instrument._id), code: instrument.code, name: instrument.name } : undefined,
    quantity: auction.quantity,
    status: auction.status,
    startPricePaise: auction.startPricePaise,
    minPricePaise: auction.minPricePaise,
    decrementPaise: auction.decrementPaise,
    intervalSeconds: auction.intervalSeconds,
    currentPricePaise: active ? priceAt(terms, startsAtMs, nowMs) : null,
    nextDropAt: nextDrop === null ? null : new Date(nextDrop).toISOString(),
    soldPricePaise: auction.soldPricePaise ?? null,
    startsAt: auction.startsAt,
    endsAt: auction.endsAt,
    closedAt: auction.closedAt ?? null,
    createdAt: auction.createdAt,
  };
}

export async function instrumentsById(auctions) {
  const ids = [...new Set(auctions.map((a) => String(a.instrumentId)))];
  const instruments = await Instrument.find({ _id: { $in: ids } }).select('code name').lean();
  return new Map(instruments.map((instrument) => [String(instrument._id), instrument]));
}