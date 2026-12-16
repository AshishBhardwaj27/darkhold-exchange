import { createHash } from 'node:crypto';

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a += 0x6d2b79f5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const WORKLOAD_DEFAULTS = Object.freeze({
  users: 50,
  priceLevels: 50, // how many price steps each side of the book spans
  midPricePaise: 10_000_000,
  tickPaise: 100,
  marketShare: 0.1, // fraction of submissions that are market orders
  cancelShare: 0.15, // fraction of operations that cancel a recent order
  crossing: 0.2, // how far buys and sells reach across the middle (controls how many orders trade)
  maxQuantity: 10,
});

/**
 * A reproducible list of operations: { order } submits, { orderId } cancels.
 * The same seed and options always give exactly the same list.
 */
export function generateWorkload({ seed = 1, operations, instrumentId = 'BENCH', ...overrides }) {
  const config = { ...WORKLOAD_DEFAULTS, ...overrides };
  const random = mulberry32(seed);
  const int = (min, max) => min + Math.floor(random() * (max - min + 1));
  const overlap = Math.floor(config.priceLevels * config.crossing);

  const priceFor = (side) => {
    // buys sit mostly below the middle, sells mostly above; `crossing` is how far they reach across it
    const ticks = side === 'BUY' ? int(-config.priceLevels, overlap) : int(-overlap, config.priceLevels);
    return config.midPricePaise + ticks * config.tickPaise;
  };

  const ops = [];
  const resting = [];
  let counter = 0;
  for (let i = 0; i < operations; i += 1) {
    if (random() < config.cancelShare && resting.length > 0) {
      // cancel something recent (more likely to still be resting)
      ops.push({ orderId: resting[int(Math.max(0, resting.length - 200), resting.length - 1)] });
      continue;
    }
    counter += 1;
    const side = random() < 0.5 ? 'BUY' : 'SELL';
    const isMarket = random() < config.marketShare;
    const order = {
      id: `o${counter}`,
      userId: `u${int(1, config.users)}`,
      instrumentId,
      side,
      type: isMarket ? 'MARKET' : 'LIMIT',
      price: isMarket ? null : priceFor(side),
      quantity: int(1, config.maxQuantity),
      sequence: counter,
    };
    if (!isMarket) resting.push(order.id);
    ops.push({ order });
  }
  return { ops, config: { seed, operations, instrumentId, ...config } };
}

/** A short fingerprint of a workload, recorded in results so anyone can check they ran the same thing. */
export function hashWorkload(ops) {
  return createHash('sha256').update(JSON.stringify(ops)).digest('hex').slice(0, 16);
}

export function countOperations(ops) {
  let submits = 0;
  let cancels = 0;
  let markets = 0;
  for (const op of ops) {
    if (op.order) {
      submits += 1;
      if (op.order.type === 'MARKET') markets += 1;
    } else cancels += 1;
  }
  return { submits, cancels, marketOrders: markets, limitOrders: submits - markets };
}
