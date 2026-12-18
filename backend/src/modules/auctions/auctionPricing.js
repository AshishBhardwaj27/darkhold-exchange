import { formatPaise } from '../../utils/money.js';
import { AUCTION_LIMITS } from './auctions.constants.js';

const isPositiveInteger = (value) => Number.isSafeInteger(value) && value > 0;

/** How many price drops happen before the floor is reached. */
export function dropsToFloor({ startPricePaise, minPricePaise, decrementPaise }) {
  return Math.ceil((startPricePaise - minPricePaise) / decrementPaise);
}

/** The auction runs through all its drops, then stays open at the floor for one more interval ("last call"). */
export function durationMsOf(terms) {
  return (dropsToFloor(terms) + 1) * terms.intervalSeconds * 1000;
}

/** The price at a given moment. Times are milliseconds since the epoch. Never goes below the floor. */
export function priceAt(terms, startsAtMs, atMs) {
  const elapsed = atMs - startsAtMs;
  if (elapsed <= 0) return terms.startPricePaise;
  const drops = Math.min(Math.floor(elapsed / (terms.intervalSeconds * 1000)), dropsToFloor(terms));
  return Math.max(terms.minPricePaise, terms.startPricePaise - drops * terms.decrementPaise);
}

export function isExpiredAt(terms, startsAtMs, atMs) {
  return atMs >= startsAtMs + durationMsOf(terms);
}

/** When the price next changes, or null once it is at the floor. */
export function nextDropAtMs(terms, startsAtMs, atMs) {
  const intervalMs = terms.intervalSeconds * 1000;
  const drops = Math.floor(Math.max(0, atMs - startsAtMs) / intervalMs);
  return drops >= dropsToFloor(terms) ? null : startsAtMs + (drops + 1) * intervalMs;
}

/**
 * Checks the terms a seller proposed against the market's rules. Returns a list of problems (empty means valid).
 * `limits` comes from the market: its price step, lowest allowed price and price cap.
 */
export function validateAuctionTerms(terms, { tickSizePaise, minPricePaise: lowestAllowedPaise, maxPricePaise }) {
  const problems = [];
  const add = (field, code, message) => problems.push({ field, code, message });
  const { quantity, startPricePaise, minPricePaise, decrementPaise, intervalSeconds } = terms;
  const L = AUCTION_LIMITS;

  if (!Number.isSafeInteger(quantity) || quantity < L.MIN_QUANTITY || quantity > L.MAX_QUANTITY) {
    add('quantity', 'AUCTION_QUANTITY_INVALID', `Quantity must be a whole number from ${L.MIN_QUANTITY} to ${L.MAX_QUANTITY}`);
  }
  for (const [field, value] of [
    ['startPricePaise', startPricePaise],
    ['minPricePaise', minPricePaise],
    ['decrementPaise', decrementPaise],
    ['intervalSeconds', intervalSeconds],
  ]) {
    if (!isPositiveInteger(value)) add(field, 'AUCTION_TERMS_NOT_INTEGER', `${field} must be a positive whole number`);
  }
  if (problems.some((p) => p.code === 'AUCTION_TERMS_NOT_INTEGER')) return problems; // the checks below need real numbers

  for (const [field, label, value] of [
    ['startPricePaise', 'The starting price', startPricePaise],
    ['minPricePaise', 'The minimum price', minPricePaise],
    ['decrementPaise', 'The price drop', decrementPaise],
  ]) {
    if (value % tickSizePaise !== 0) add(field, 'INVALID_PRICE_TICK', `${label} must be a multiple of ${formatPaise(tickSizePaise)}`);
  }
  if (startPricePaise <= minPricePaise) {
    add('startPricePaise', 'AUCTION_PRICE_RANGE', 'The starting price must be higher than the minimum price');
  }
  if (minPricePaise < lowestAllowedPaise) {
    add('minPricePaise', 'PRICE_BELOW_MINIMUM', `The minimum price cannot be below ${formatPaise(lowestAllowedPaise)}`);
  }
  if (startPricePaise > maxPricePaise) {
    add('startPricePaise', 'PRICE_ABOVE_COLLAR', `The starting price cannot be above this market's price cap of ${formatPaise(maxPricePaise)}`);
  }
  if (startPricePaise > minPricePaise && decrementPaise > startPricePaise - minPricePaise) {
    add('decrementPaise', 'AUCTION_DECREMENT_TOO_LARGE', 'The price drop cannot be larger than the gap between the starting and minimum prices');
  }
  if (intervalSeconds < L.MIN_INTERVAL_SECONDS || intervalSeconds > L.MAX_INTERVAL_SECONDS) {
    add('intervalSeconds', 'AUCTION_INTERVAL_OUT_OF_RANGE', `The interval must be between ${L.MIN_INTERVAL_SECONDS} seconds and 24 hours`);
  }
  if (startPricePaise > minPricePaise && (dropsToFloor(terms) > L.MAX_DROPS || durationMsOf(terms) > L.MAX_DURATION_MS)) {
    add('decrementPaise', 'AUCTION_TOO_LONG', `An auction can have at most ${L.MAX_DROPS} price drops and last at most 7 days`);
  }
  return problems;
}
