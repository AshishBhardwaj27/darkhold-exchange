import { describe, it, expect } from 'vitest';
import {
  dropsToFloor, durationMsOf, priceAt, nextDropAtMs, phaseOf, progressOf, serverOffsetMs,
  formatCountdown, formatDuration, suggestTerms, validateAuctionForm, previewSchedule,
} from './auctionMath.js';

const T0 = Date.parse('2026-12-20T10:00:00.000Z');
const auction = {
  status: 'ACTIVE', startPricePaise: 300_000, minPricePaise: 200_000, decrementPaise: 25_000, intervalSeconds: 30,
  startsAt: '2026-12-20T10:00:00.000Z', endsAt: new Date(T0 + 150_000).toISOString(),
};

describe('auction price schedule (the same maths as the server)', () => {
  it('holds the price until each interval has fully passed', () => {
    expect(priceAt(auction, T0)).toBe(300_000);
    expect(priceAt(auction, T0 + 29_999)).toBe(300_000);
    expect(priceAt(auction, T0 + 30_000)).toBe(275_000);
    expect(priceAt(auction, T0 + 119_999)).toBe(225_000);
    expect(priceAt(auction, T0 + 120_000)).toBe(200_000);
    expect(priceAt(auction, T0 - 5_000)).toBe(300_000);
    expect(priceAt(auction, T0 + 10 ** 15)).toBe(200_000);
  });

  it('never drops below the floor when the last step would overshoot it', () => {
    const uneven = { ...auction, minPricePaise: 210_000 };
    expect(dropsToFloor(uneven)).toBe(4);
    expect(priceAt(uneven, T0 + 90_000)).toBe(225_000);
    expect(priceAt(uneven, T0 + 120_000)).toBe(210_000);
  });

  it('runs through the drops and then one more interval', () => {
    expect(durationMsOf(auction)).toBe(150_000);
  });

  it('knows when the price next changes, and when it will not', () => {
    expect(nextDropAtMs(auction, T0)).toBe(T0 + 30_000);
    expect(nextDropAtMs(auction, T0 + 100_000)).toBe(T0 + 120_000);
    expect(nextDropAtMs(auction, T0 + 120_000)).toBeNull();
  });

  it('describes where the auction is in its life', () => {
    expect(phaseOf(auction, T0)).toBe('FALLING');
    expect(phaseOf(auction, T0 + 120_000)).toBe('LAST_CALL');
    expect(phaseOf(auction, T0 + 150_000)).toBe('ENDING');
    expect(phaseOf({ ...auction, status: 'SOLD' }, T0)).toBe('SOLD');
  });

  it('measures how far the price has fallen', () => {
    expect(progressOf(auction, T0)).toBe(0);
    expect(progressOf(auction, T0 + 60_000)).toBe(50);
    expect(progressOf(auction, T0 + 130_000)).toBe(100);
  });
});

describe('server clock and time formatting', () => {
  it('works out how far ahead the server is', () => {
    expect(serverOffsetMs('2026-12-20T10:00:05.000Z', T0)).toBe(5_000);
    expect(serverOffsetMs('not a date', T0)).toBe(0);
  });

  it('formats countdowns, rounding up and never going negative', () => {
    expect(formatCountdown(0)).toBe('0:00');
    expect(formatCountdown(7_000)).toBe('0:07');
    expect(formatCountdown(7_500)).toBe('0:08');
    expect(formatCountdown(65_000)).toBe('1:05');
    expect(formatCountdown(3_723_000)).toBe('1h 02m');
    expect(formatCountdown(-4_000)).toBe('0:00');
  });

  it('formats durations in words', () => {
    expect(formatDuration(150_000)).toBe('2 min 30 s');
    expect(formatDuration(3_600_000)).toBe('1 h');
    expect(formatDuration(45_000)).toBe('45 s');
    expect(formatDuration(0)).toBe('0 s');
  });
});

describe('the start-an-auction form', () => {
  const rules = { tickSizePaise: 100, minPricePaise: 100, maxResalePricePaise: 240_000, multiplierBps: 12_000 };
  const good = { quantityInput: '2', startInput: '2200', minInput: '1800', decrementInput: '100', intervalInput: '30', rules, freeUnits: 3 };
  const errorsFor = (changes) => validateAuctionForm({ ...good, ...changes }).errors;

  it('suggests terms: start at the cap, fall to face value in about ten steps', () => {
    expect(suggestTerms({ faceValuePaise: 200_000, rules })).toEqual({ start: 240_000, min: 200_000, decrement: 4_000, interval: 30 });
  });

  it('turns good input into integer paise and summarises the schedule', () => {
    const result = validateAuctionForm(good);
    expect(result.ok).toBe(true);
    expect(result.values).toEqual({ quantity: 2, startPricePaise: 220_000, minPricePaise: 180_000, decrementPaise: 10_000, intervalSeconds: 30 });
    expect(result.summary).toEqual({ drops: 4, durationMs: 150_000 });
  });

  it('mirrors the server rules with clear messages', () => {
    expect(errorsFor({ startInput: '2500' }).start).toMatch(/maximum resale price is ₹2,400\.00/);
    expect(errorsFor({ startInput: '2200.50' }).start).toMatch(/multiple of/);
    expect(errorsFor({ startInput: '1800' }).start).toMatch(/higher than the minimum/);
    expect(errorsFor({ minInput: '0.50' }).min).toMatch(/minimum price is/);
    expect(errorsFor({ decrementInput: '500' }).decrement).toMatch(/cannot be larger/);
    expect(errorsFor({ intervalInput: '2' }).interval).toMatch(/from 5/);
    expect(errorsFor({ quantityInput: '0' }).quantity).toMatch(/from 1 to 100/);
    expect(errorsFor({ quantityInput: '5' }).quantity).toBe('You have 3 free tickets of this item');
    expect(errorsFor({ startInput: 'abc' }).start).toMatch(/Enter a price/);
  });

  it('refuses schedules with too many price drops', () => {
    const wide = { tickSizePaise: 1, minPricePaise: 1, maxResalePricePaise: 10_000_000, multiplierBps: 12_000 };
    const result = validateAuctionForm({ ...good, rules: wide, startInput: '50000', minInput: '0.01', decrementInput: '10' });
    expect(result.errors.decrement).toMatch(/5000 price drops/);
  });

  it('previews the schedule, shortening long ones', () => {
    const short = previewSchedule({ startPricePaise: 300_000, minPricePaise: 200_000, decrementPaise: 25_000, intervalSeconds: 30 });
    expect(short.hidden).toBe(0);
    expect(short.rows).toHaveLength(5);
    expect(short.rows[0]).toEqual({ afterMs: 0, pricePaise: 300_000 });
    expect(short.rows[4]).toEqual({ afterMs: 120_000, pricePaise: 200_000 });

    const long = previewSchedule({ startPricePaise: 300_000, minPricePaise: 200_000, decrementPaise: 5_000, intervalSeconds: 30 }, 5);
    expect(long.rows).toHaveLength(5);
    expect(long.hidden).toBe(16);
    expect(long.rows[4].pricePaise).toBe(200_000);
  });
});
