import { formatPaise, formatMultiplier } from './money.js';
import { parseRupeesToPaise } from './orderMath.js';

export const AUCTION_LIMITS = Object.freeze({
  MAX_QUANTITY: 100,
  MIN_INTERVAL_SECONDS: 5,
  MAX_INTERVAL_SECONDS: 24 * 60 * 60,
  MAX_DROPS: 1000,
  MAX_DURATION_MS: 7 * 24 * 60 * 60 * 1000,
});

/** How many price drops happen before the floor is reached (the same maths as the server). */
export function dropsToFloor({ startPricePaise, minPricePaise, decrementPaise }) {
  return Math.ceil((startPricePaise - minPricePaise) / decrementPaise);
}

/** The auction runs through all its drops, then stays open at the floor for one more interval ("last call"). */
export const durationMsOf = (terms) => (dropsToFloor(terms) + 1) * terms.intervalSeconds * 1000;

/** The price at `nowMs` (SERVER time, ms since the epoch) for an auction from the API. Never goes below the floor. */
export function priceAt(auction, nowMs) {
  const elapsed = nowMs - Date.parse(auction.startsAt);
  if (elapsed <= 0) return auction.startPricePaise;
  const drops = Math.min(Math.floor(elapsed / (auction.intervalSeconds * 1000)), dropsToFloor(auction));
  return Math.max(auction.minPricePaise, auction.startPricePaise - drops * auction.decrementPaise);
}

/** When the price next changes (ms since the epoch), or null once it is at the floor. */
export function nextDropAtMs(auction, nowMs) {
  const startsAtMs = Date.parse(auction.startsAt);
  const intervalMs = auction.intervalSeconds * 1000;
  const drops = Math.floor(Math.max(0, nowMs - startsAtMs) / intervalMs);
  return drops >= dropsToFloor(auction) ? null : startsAtMs + (drops + 1) * intervalMs;
}

/** Where an auction is in its life: FALLING, LAST_CALL, ENDING (past its end, waiting for the server) or its final status. */
export function phaseOf(auction, nowMs) {
  if (auction.status !== 'ACTIVE') return auction.status;
  if (nowMs >= Date.parse(auction.endsAt)) return 'ENDING';
  return nextDropAtMs(auction, nowMs) === null ? 'LAST_CALL' : 'FALLING';
}

/** How much of the way from the start price down to the floor the price has come, 0 to 100. */
export function progressOf(auction, nowMs) {
  const range = auction.startPricePaise - auction.minPricePaise;
  if (range <= 0) return 0;
  return Math.round(((auction.startPricePaise - priceAt(auction, nowMs)) / range) * 100);
}

/** How far the server's clock is ahead of ours, from a `serverTime` the API sent us. */
export function serverOffsetMs(serverTimeIso, clientNowMs = Date.now()) {
  const server = Date.parse(serverTimeIso);
  return Number.isFinite(server) ? server - clientNowMs : 0;
}

/** 7000 -> "0:07", 65000 -> "1:05", 3723000 -> "1h 02m". Rounds up, never negative. */
export function formatCountdown(ms) {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  if (seconds >= 3600) {
    return `${Math.floor(seconds / 3600)}h ${String(Math.floor((seconds % 3600) / 60)).padStart(2, '0')}m`;
  }
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** 150000 -> "2 min 30 s". */
export function formatDuration(ms) {
  const total = Math.round(ms / 1000);
  const parts = [];
  if (total >= 3600) parts.push(`${Math.floor(total / 3600)} h`);
  if (Math.floor((total % 3600) / 60) > 0) parts.push(`${Math.floor((total % 3600) / 60)} min`);
  if (total % 60 > 0 || parts.length === 0) parts.push(`${total % 60} s`);
  return parts.join(' ');
}

/** Starting terms the form fills in: start at the cap, fall towards face value in about ten steps. All in paise. */
export function suggestTerms({ faceValuePaise, rules }) {
  const tick = rules.tickSizePaise;
  const start = rules.maxResalePricePaise;
  const min = Math.max(rules.minPricePaise, Math.min(start - tick, Math.ceil(faceValuePaise / tick) * tick));
  const decrement = Math.max(tick, Math.floor((start - min) / 10 / tick) * tick);
  return { start, min, decrement, interval: 30 };
}

function parseWhole(input) {
  const text = String(input ?? '').trim();
  return /^\d{1,6}$/.test(text) ? Number(text) : null;
}

/** Instant feedback that mirrors the server's rules. The server still has the last word. */
export function validateAuctionForm({ quantityInput, startInput, minInput, decrementInput, intervalInput, rules, freeUnits }) {
  const errors = {};
  const tick = rules.tickSizePaise;
  const onStep = (paise) => paise % tick === 0;
  const stepText = `must be a multiple of ${formatPaise(tick)}`;
  const priceHelp = 'Enter a price in rupees, for example 2300 or 2300.50';

  const quantity = parseWhole(quantityInput);
  if (quantity === null || quantity < 1 || quantity > AUCTION_LIMITS.MAX_QUANTITY) {
    errors.quantity = `Enter a whole number from 1 to ${AUCTION_LIMITS.MAX_QUANTITY}`;
  } else if (quantity > freeUnits) {
    errors.quantity = freeUnits === 0 ? 'You have no free tickets of this item' : `You have ${freeUnits} free ticket${freeUnits === 1 ? '' : 's'} of this item`;
  }

  const start = parseRupeesToPaise(startInput);
  if (start === null) errors.start = priceHelp;
  else if (!onStep(start)) errors.start = `The starting price ${stepText}`;
  else if (start > rules.maxResalePricePaise) {
    errors.start = `The maximum resale price is ${formatPaise(rules.maxResalePricePaise)} (${formatMultiplier(rules.multiplierBps)} face value)`;
  }

  const min = parseRupeesToPaise(minInput);
  if (min === null) errors.min = priceHelp;
  else if (min < rules.minPricePaise) errors.min = `The minimum price is ${formatPaise(rules.minPricePaise)}`;
  else if (!onStep(min)) errors.min = `The minimum price ${stepText}`;

  if (!errors.start && !errors.min && start <= min) errors.start = 'The starting price must be higher than the minimum price';

  const decrement = parseRupeesToPaise(decrementInput);
  if (decrement === null) errors.decrement = priceHelp;
  else if (!onStep(decrement)) errors.decrement = `The price drop ${stepText}`;
  else if (!errors.start && !errors.min && decrement > start - min) {
    errors.decrement = 'The price drop cannot be larger than the gap between the starting and minimum prices';
  }

  const interval = parseWhole(intervalInput);
  if (interval === null || interval < AUCTION_LIMITS.MIN_INTERVAL_SECONDS || interval > AUCTION_LIMITS.MAX_INTERVAL_SECONDS) {
    errors.interval = `Enter seconds, from ${AUCTION_LIMITS.MIN_INTERVAL_SECONDS} to ${AUCTION_LIMITS.MAX_INTERVAL_SECONDS} (24 hours)`;
  }

  if (Object.keys(errors).length === 0) {
    const terms = { startPricePaise: start, minPricePaise: min, decrementPaise: decrement, intervalSeconds: interval };
    const drops = dropsToFloor(terms);
    if (drops > AUCTION_LIMITS.MAX_DROPS) errors.decrement = `That needs ${drops} price drops. The most allowed is ${AUCTION_LIMITS.MAX_DROPS}.`;
    else if (durationMsOf(terms) > AUCTION_LIMITS.MAX_DURATION_MS) errors.interval = 'An auction can last at most 7 days';
  }

  const ok = Object.keys(errors).length === 0;
  const values = ok ? { quantity, startPricePaise: start, minPricePaise: min, decrementPaise: decrement, intervalSeconds: interval } : null;
  return { ok, errors, values, summary: ok ? { drops: dropsToFloor(values), durationMs: durationMsOf(values) } : null };
}

/** A short preview of the schedule: { rows: [{ afterMs, pricePaise }], hidden } (long schedules show the start and the floor). */
export function previewSchedule(terms, maxRows = 7) {
  const drops = dropsToFloor(terms);
  const row = (k) => ({
    afterMs: k * terms.intervalSeconds * 1000,
    pricePaise: Math.max(terms.minPricePaise, terms.startPricePaise - k * terms.decrementPaise),
  });
  const upTo = (n) => Array.from({ length: n + 1 }, (_, k) => k);
  const indexes = drops + 1 <= maxRows ? upTo(drops) : [...upTo(maxRows - 2), drops];
  return { rows: indexes.map(row), hidden: drops + 1 - indexes.length };
}
