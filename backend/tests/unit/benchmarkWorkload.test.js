import { describe, it, expect } from 'vitest';
import { generateWorkload, hashWorkload, countOperations } from '../../benchmarks/lib/workload.js';

describe('workload generator', () => {
  it('is reproducible: the same seed gives exactly the same operations and the same hash', () => {
    const a = generateWorkload({ seed: 7, operations: 2000 });
    const b = generateWorkload({ seed: 7, operations: 2000 });
    expect(b.ops).toEqual(a.ops);
    expect(hashWorkload(b.ops)).toBe(hashWorkload(a.ops));
  });

  it('a different seed or different options give a different workload', () => {
    const base = hashWorkload(generateWorkload({ seed: 7, operations: 500 }).ops);
    expect(hashWorkload(generateWorkload({ seed: 8, operations: 500 }).ops)).not.toBe(base);
    expect(hashWorkload(generateWorkload({ seed: 7, operations: 500, priceLevels: 500 }).ops)).not.toBe(base);
  });

  it('produces the requested number of operations with a realistic mix', () => {
    const { ops } = generateWorkload({ seed: 1, operations: 5000 });
    const mix = countOperations(ops);
    expect(ops).toHaveLength(5000);
    expect(mix.submits + mix.cancels).toBe(5000);
    expect(mix.cancels).toBeGreaterThan(300); // about 15%
    expect(mix.marketOrders).toBeGreaterThan(100); // about 10% of submissions
    expect(mix.limitOrders).toBeGreaterThan(mix.marketOrders);
  });

  it('only creates valid orders: integer prices on the price step, positive quantities, unique ids', () => {
    const { ops, config } = generateWorkload({ seed: 3, operations: 3000 });
    const ids = new Set();
    for (const { order } of ops.filter((op) => op.order)) {
      expect(ids.has(order.id)).toBe(false);
      ids.add(order.id);
      expect(Number.isSafeInteger(order.quantity) && order.quantity >= 1 && order.quantity <= config.maxQuantity).toBe(true);
      if (order.type === 'LIMIT') {
        expect(Number.isSafeInteger(order.price)).toBe(true);
        expect(Math.abs(order.price - config.midPricePaise) % config.tickPaise).toBe(0);
      } else {
        expect(order.price).toBeNull();
      }
    }
  });

  it('only cancels orders that were submitted earlier', () => {
    const { ops } = generateWorkload({ seed: 5, operations: 3000 });
    const seen = new Set();
    for (const op of ops) {
      if (op.order) seen.add(op.order.id);
      else expect(seen.has(op.orderId)).toBe(true);
    }
  });
});
