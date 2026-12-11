import { multiplyBps, formatPaise } from '../../utils/money.js';
import { AppError } from '../../utils/AppError.js';

/** Instrument override wins; otherwise the category's multiplier applies. */
export function resolveMultiplier({ instrument, category }) {
  if (instrument.maxResaleBpsOverride != null) {
    return { bps: instrument.maxResaleBpsOverride, source: 'INSTRUMENT' };
  }
  return { bps: category.maxResaleBps, source: 'CATEGORY' };
}

const floorToTick = (paise, tick) => paise - (paise % tick);

/** Everything the order pipeline needs to judge a price. All values are integer paise. */
export function computePricing({ instrument, category }) {
  const { bps, source } = resolveMultiplier({ instrument, category });
  const tick = instrument.tickSizePaise;
  const rawMax = multiplyBps(instrument.faceValuePaise, bps); // exact integer maths
  return {
    faceValuePaise: instrument.faceValuePaise,
    tickSizePaise: tick,
    multiplierBps: bps,
    multiplierSource: source,
    minPricePaise: tick,
    maxResalePricePaise: floorToTick(rawMax, tick),
  };
}

/** 12000 -> "1.20x", 12050 -> "1.205x" (string work only, no floating point). */
export function formatMultiplier(bps) {
  const whole = Math.floor(bps / 10_000);
  const fraction = String(bps % 10_000).padStart(4, '0').replace(/0+$/, '').padEnd(2, '0');
  return `${whole}.${fraction}x`;
}

/**
 * Checks a LIMIT order price. Returns null when fine, otherwise
 * { code, message, details } with a message safe to show to users.
 * (Returning, rather than throwing, lets M5 record the rejection before replying.)
 */
export function validateLimitPrice(pricing, pricePaise) {
  const details = {
    pricePaise,
    minPricePaise: pricing.minPricePaise,
    maxPricePaise: pricing.maxResalePricePaise,
    tickSizePaise: pricing.tickSizePaise,
    faceValuePaise: pricing.faceValuePaise,
    multiplierBps: pricing.multiplierBps,
  };

  if (!Number.isSafeInteger(pricePaise) || pricePaise <= 0) {
    return { code: 'INVALID_PRICE', message: 'Price must be a positive whole number of paise', details };
  }
  if (pricePaise < pricing.minPricePaise) {
    return {
      code: 'PRICE_BELOW_MINIMUM',
      message: `Price ${formatPaise(pricePaise)} is below the minimum price of ${formatPaise(pricing.minPricePaise)}`,
      details,
    };
  }
  if (pricePaise > pricing.maxResalePricePaise) {
    return {
      code: 'PRICE_ABOVE_COLLAR',
      message:
        `Price ${formatPaise(pricePaise)} is above the maximum resale price of ` +
        `${formatPaise(pricing.maxResalePricePaise)} for this item ` +
        `(${formatMultiplier(pricing.multiplierBps)} its face value of ${formatPaise(pricing.faceValuePaise)})`,
      details,
    };
  }
  if (pricePaise % pricing.tickSizePaise !== 0) {
    return {
      code: 'INVALID_PRICE_TICK',
      message: `Price must be a multiple of ${formatPaise(pricing.tickSizePaise)}`,
      details,
    };
  }
  return null;
}

export function assertLimitPrice(pricing, pricePaise) {
  const violation = validateLimitPrice(pricing, pricePaise);
  if (violation) throw AppError.unprocessable(violation.message, violation.code, violation.details);
}