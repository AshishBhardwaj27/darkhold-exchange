import { OrderBook, SIDE, ORDER_TYPE } from '../../src/modules/matching-engine/index.js';

export const INSTRUMENT_ID = 'INS-1';

let counter = 0;

export function newBook(options) {
  return new OrderBook(INSTRUMENT_ID, options);
}

// By default every order gets a unique id, userId and increasing sequence.
// Pass `extra` to override, e.g. { id: 'S1', userId: 'alice' }.
export function limit(side, price, quantity, extra = {}) {
  counter += 1;
  return {
    id: `ord-${counter}`,
    userId: `user-${counter}`,
    instrumentId: INSTRUMENT_ID,
    side,
    type: ORDER_TYPE.LIMIT,
    price,
    quantity,
    sequence: counter,
    ...extra,
  };
}

export function market(side, quantity, extra = {}) {
  counter += 1;
  return {
    id: `ord-${counter}`,
    userId: `user-${counter}`,
    instrumentId: INSTRUMENT_ID,
    side,
    type: ORDER_TYPE.MARKET,
    price: null,
    quantity,
    sequence: counter,
    ...extra,
  };
}

export const buy = (price, quantity, extra) => limit(SIDE.BUY, price, quantity, extra);
export const sell = (price, quantity, extra) => limit(SIDE.SELL, price, quantity, extra);
export const marketBuy = (quantity, extra) => market(SIDE.BUY, quantity, extra);
export const marketSell = (quantity, extra) => market(SIDE.SELL, quantity, extra);

// Small, fast, seedable random number generator, so "random" tests are reproducible.
export function mulberry32(seed) {
  let a = seed;
  return function next() {
    a += 0x6d2b79f5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Runs a reproducible random mix of limit orders, market orders and cancels.
 * Returns everything needed to check the results afterwards.
 */
export function runRandomWorkload(
  book,
  { seed = 1, operations = 1000, users = 20, minPrice = 90, maxPrice = 110, maxQuantity = 20, checkEvery = 0 } = {}
) {
  const random = mulberry32(seed);
  const int = (min, max) => min + Math.floor(random() * (max - min + 1));

  const submitted = new Map(); // orderId -> original input
  const latest = new Map(); // orderId -> latest plain state reported by the engine
  const trades = [];
  const submittedIds = [];

  for (let i = 0; i < operations; i++) {
    const roll = random();
    let result;

    if (roll < 0.2 && submittedIds.length > 0) {
      const id = submittedIds[int(0, submittedIds.length - 1)];
      if (book.getOrder(id) === null) continue; // already filled or cancelled
      result = book.cancel(id);
    } else {
      const side = random() < 0.5 ? SIDE.BUY : SIDE.SELL;
      const userId = `user-${int(1, users)}`;
      const quantity = int(1, maxQuantity);
      const input =
        roll < 0.3
          ? market(side, quantity, { userId })
          : limit(side, int(minPrice, maxPrice), quantity, { userId });
      submitted.set(input.id, input);
      submittedIds.push(input.id);
      result = book.submit(input);
    }

    trades.push(...result.trades);
    for (const update of result.orderUpdates) latest.set(update.id, update);

    if (checkEvery > 0 && i % checkEvery === 0) {
      const problems = book.checkInvariants();
      if (problems.length > 0) {
        throw new Error(`Invariants broken after operation ${i}: ${problems.join('; ')}`);
      }
    }
  }
  return { submitted, latest, trades };
}