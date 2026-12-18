import { describe, it, expect } from 'vitest';
import {
  dropsToFloor,
  durationMsOf,
  priceAt,
  isExpiredAt,
  nextDropAtMs,
  validateAuctionTerms,
} from '../../src/modules/auctions/auctionPricing.js';

const terms = { startPricePaise: 300_000, minPricePaise: 200_000, decrementPaise: 25_000, intervalSeconds: 30 };
const T0 = 1_000_000;

describe('auction price schedule', () => {
  it('counts the drops to the floor, rounding up when the gap is not an exact multiple', () => {
    expect(dropsToFloor(terms)).toBe(4);
    expect(dropsToFloor({ ...terms, minPricePaise: 210_000 })).toBe(4);
  });

  it('runs through the drops and then one more interval at the floor', () => {
    expect(durationMsOf(terms)).toBe(150_000);
  });

  it('holds the price until each interval has fully passed', () => {
    expect(priceAt(terms, T0, T0)).toBe(300_000);
    expect(priceAt(terms, T0, T0 + 29_999)).toBe(300_000);
    expect(priceAt(terms, T0, T0 + 30_000)).toBe(275_000);
    expect(priceAt(terms, T0, T0 + 119_999)).toBe(225_000);
    expect(priceAt(terms, T0, T0 + 120_000)).toBe(200_000);
    expect(priceAt(terms, T0, T0 + 149_999)).toBe(200_000);
  });

  it('uses the start price before the start time', () => {
    expect(priceAt(terms, T0, T0 - 5_000)).toBe(300_000);
  });

  it('never goes below the floor, even when the last drop would overshoot it', () => {
    const uneven = { ...terms, minPricePaise: 210_000 };
    expect(priceAt(uneven, T0, T0 + 90_000)).toBe(225_000);
    expect(priceAt(uneven, T0, T0 + 120_000)).toBe(210_000);
    expect(priceAt(terms, T0, T0 + 10 ** 15)).toBe(200_000);
  });

  it('expires exactly at the end of the last-call interval', () => {
    expect(isExpiredAt(terms, T0, T0 + 149_999)).toBe(false);
    expect(isExpiredAt(terms, T0, T0 + 150_000)).toBe(true);
  });

  it('reports when the price next changes, and null at the floor', () => {
    expect(nextDropAtMs(terms, T0, T0 - 5)).toBe(T0 + 30_000);
    expect(nextDropAtMs(terms, T0, T0)).toBe(T0 + 30_000);
    expect(nextDropAtMs(terms, T0, T0 + 100_000)).toBe(T0 + 120_000);
    expect(nextDropAtMs(terms, T0, T0 + 120_000)).toBeNull();
  });
});

describe('auction terms validation', () => {
  const limits = { tickSizePaise: 1_000, minPricePaise: 1_000, maxPricePaise: 240_000 };
  const good = { quantity: 2, startPricePaise: 200_000, minPricePaise: 150_000, decrementPaise: 10_000, intervalSeconds: 30 };
  const codesFor = (changes, rules = limits) => validateAuctionTerms({ ...good, ...changes }, rules).map((p) => p.code);

  it('accepts sensible terms', () => {
    expect(validateAuctionTerms(good, limits)).toEqual([]);
  });

  it('rejects prices that are not on the price step', () => {
    expect(codesFor({ startPricePaise: 200_500 })).toContain('INVALID_PRICE_TICK');
    expect(codesFor({ decrementPaise: 10_500 })).toContain('INVALID_PRICE_TICK');
  });

  it('enforces the anti-scalping cap and the market minimum', () => {
    expect(codesFor({ startPricePaise: 250_000 })).toContain('PRICE_ABOVE_COLLAR');
    expect(codesFor({ minPricePaise: 500 })).toContain('PRICE_BELOW_MINIMUM');
  });

  it('requires a start above the floor and a sensible drop size', () => {
    expect(codesFor({ startPricePaise: 150_000 })).toContain('AUCTION_PRICE_RANGE');
    expect(codesFor({ decrementPaise: 60_000 })).toContain('AUCTION_DECREMENT_TOO_LARGE');
  });

  it('limits the interval, the number of drops and the quantity', () => {
    expect(codesFor({ intervalSeconds: 2 })).toContain('AUCTION_INTERVAL_OUT_OF_RANGE');
    const wide = { tickSizePaise: 1, minPricePaise: 1, maxPricePaise: 10_000_000 };
    expect(codesFor({ startPricePaise: 5_000_000, minPricePaise: 1, decrementPaise: 1_000 }, wide)).toContain('AUCTION_TOO_LONG');
    expect(codesFor({ quantity: 0 })).toContain('AUCTION_QUANTITY_INVALID');
    expect(codesFor({ quantity: 101 })).toContain('AUCTION_QUANTITY_INVALID');
  });

  it('reports non-integers as problems instead of throwing', () => {
    expect(codesFor({ startPricePaise: 200_000.5 })).toContain('AUCTION_TERMS_NOT_INTEGER');
    expect(codesFor({ intervalSeconds: '30' })).toContain('AUCTION_TERMS_NOT_INTEGER');
  });
});
