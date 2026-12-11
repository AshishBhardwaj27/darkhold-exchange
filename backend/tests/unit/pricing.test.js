import { describe, it, expect } from 'vitest';
import {
  computePricing,
  validateLimitPrice,
  assertLimitPrice,
  formatMultiplier,
} from '../../src/modules/assets/pricing.js';

const pricingFor = (instrument, category) =>
  computePricing({
    instrument: { faceValuePaise: 200_000, tickSizePaise: 100, maxResaleBpsOverride: null, ...instrument },
    category: { maxResaleBps: 12_000, ...category },
  });

describe('collar calculation', () => {
  it('matches the example from the brief: ₹2,000 at 1.2x allows up to ₹2,400', () => {
    const pricing = pricingFor();
    expect(pricing.maxResalePricePaise).toBe(240_000);
    expect(pricing.multiplierSource).toBe('CATEGORY');
    expect(pricing.minPricePaise).toBe(100);
  });

  it('an instrument override beats the category multiplier', () => {
    const pricing = pricingFor({ maxResaleBpsOverride: 20_000 });
    expect(pricing.maxResalePricePaise).toBe(400_000);
    expect(pricing.multiplierSource).toBe('INSTRUMENT');
  });

  it('different categories give different limits for the same face value', () => {
    expect(pricingFor({}, { maxResaleBps: 11_000 }).maxResalePricePaise).toBe(220_000);
    expect(pricingFor({}, { maxResaleBps: 15_000 }).maxResalePricePaise).toBe(300_000);
  });

  it('rounds the cap down to the tick size', () => {
    // 99,950 x 1.2 = 119,940 -> largest multiple of 50 that is <= 119,940
    const pricing = pricingFor({ faceValuePaise: 99_950, tickSizePaise: 50 });
    expect(pricing.maxResalePricePaise).toBe(119_900);
  });

  it('formats multipliers without floating point', () => {
    expect(formatMultiplier(12_000)).toBe('1.20x');
    expect(formatMultiplier(10_000)).toBe('1.00x');
    expect(formatMultiplier(15_000)).toBe('1.50x');
    expect(formatMultiplier(20_000)).toBe('2.00x');
    expect(formatMultiplier(12_050)).toBe('1.205x');
  });
});

describe('limit price validation', () => {
  const pricing = pricingFor();

  it('accepts prices from the minimum up to exactly the cap', () => {
    expect(validateLimitPrice(pricing, 100)).toBeNull();
    expect(validateLimitPrice(pricing, 200_000)).toBeNull();
    expect(validateLimitPrice(pricing, 240_000)).toBeNull();
  });

  it('rejects one tick above the cap with a clear message', () => {
    const violation = validateLimitPrice(pricing, 240_100);
    expect(violation.code).toBe('PRICE_ABOVE_COLLAR');
    expect(violation.message).toContain('₹2,401.00');
    expect(violation.message).toContain('₹2,400.00');
    expect(violation.message).toContain('1.20x');
    expect(violation.message).toContain('₹2,000.00');
    expect(violation.details).toMatchObject({ pricePaise: 240_100, maxPricePaise: 240_000 });
  });

  it('rejects prices below the minimum', () => {
    expect(validateLimitPrice(pricing, 50).code).toBe('PRICE_BELOW_MINIMUM');
  });

  it('rejects prices that are not a multiple of the tick', () => {
    expect(validateLimitPrice(pricing, 150_050).code).toBe('INVALID_PRICE_TICK');
  });

  it('reports the collar before the tick problem', () => {
    expect(validateLimitPrice(pricing, 250_050).code).toBe('PRICE_ABOVE_COLLAR');
  });

  it.each([[0], [-100], [150.5], [NaN], ['200000'], [null], [undefined]])(
    'rejects the non-price value %s',
    (value) => {
      expect(validateLimitPrice(pricing, value).code).toBe('INVALID_PRICE');
    }
  );

  it('assertLimitPrice throws a 422 AppError carrying the code and details', () => {
    let error;
    try {
      assertLimitPrice(pricing, 999_900);
    } catch (err) {
      error = err;
    }
    expect(error.statusCode).toBe(422);
    expect(error.code).toBe('PRICE_ABOVE_COLLAR');
    expect(error.details.maxPricePaise).toBe(240_000);
    expect(() => assertLimitPrice(pricing, 240_000)).not.toThrow();
  });
});