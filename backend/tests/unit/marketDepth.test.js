import { describe, it, expect } from 'vitest';
import { toCumulative } from '../../src/modules/market-data/marketData.service.js';

describe('toCumulative (depth chart data)', () => {
  it('adds a running total, best price first', () => {
    const levels = [
      { price: 220_000, quantity: 2, orderCount: 1 },
      { price: 230_000, quantity: 3, orderCount: 2 },
      { price: 240_000, quantity: 5, orderCount: 1 },
    ];
    expect(toCumulative(levels)).toEqual([
      { price: 220_000, quantity: 2, cumulativeQuantity: 2 },
      { price: 230_000, quantity: 3, cumulativeQuantity: 5 },
      { price: 240_000, quantity: 5, cumulativeQuantity: 10 },
    ]);
  });

  it('handles an empty side', () => {
    expect(toCumulative([])).toEqual([]);
  });
});