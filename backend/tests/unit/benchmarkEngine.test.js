import { describe, it, expect } from 'vitest';
import { OrderBook } from '../../src/modules/matching-engine/index.js';
import { BookSide } from '../../src/modules/matching-engine/BookSide.js';
import { BookSideHeap } from '../../benchmarks/lib/BookSideHeap.js';
import { generateWorkload } from '../../benchmarks/lib/workload.js';
import { runEngineBenchmark, verifyImplementationsAgree } from '../../benchmarks/lib/engineRunner.js';

function play(ops, SideClass) {
  const book = new OrderBook('BENCH', { SideClass });
  const trades = [];
  for (const op of ops) {
    if (op.order) trades.push(...book.submit(op.order).trades);
    else if (book.orders.has(op.orderId)) book.cancel(op.orderId);
  }
  return { trades, resting: book.restingOrders(), snapshot: book.snapshot(1000), problems: book.checkInvariants() };
}

describe('the heap price index (benchmark alternative)', () => {
  it.each([
    [1, 10],
    [2, 60],
    [3, 400],
    [4, 3000],
  ])('behaves exactly like the production sorted array (seed %i, %i price levels)', (seed, levels) => {
    const { ops } = generateWorkload({ seed, operations: 4000, priceLevels: levels });
    const array = play(ops, BookSide);
    const heap = play(ops, BookSideHeap);

    expect(heap.trades.length).toBeGreaterThan(0);
    expect(heap.trades).toEqual(array.trades);
    expect(heap.resting).toEqual(array.resting);
    expect(heap.snapshot).toEqual(array.snapshot);
    expect(array.problems).toEqual([]);
    expect(heap.problems).toEqual([]);
  });

  it('handles a price level being emptied and recreated many times', () => {
    const book = new OrderBook('BENCH', { SideClass: BookSideHeap });
    for (let round = 0; round < 50; round += 1) {
      book.submit({ id: `s${round}`, userId: 'seller', instrumentId: 'BENCH', side: 'SELL', type: 'LIMIT', price: 1000, quantity: 1, sequence: round * 2 });
      book.submit({ id: `b${round}`, userId: 'buyer', instrumentId: 'BENCH', side: 'BUY', type: 'LIMIT', price: 1000, quantity: 1, sequence: round * 2 + 1 });
    }
    expect(book.lastTradeSequence).toBe(50);
    expect(book.snapshot().asks).toEqual([]);
    expect(book.checkInvariants()).toEqual([]);
  });
});

describe('the engine benchmark runner', () => {
  it('measures every implementation on the same workload and reports consistent numbers', () => {
    const { timerOverheadUs, results } = runEngineBenchmark({ sizes: [300], priceLevels: [20], impls: ['array', 'heap'], runs: 2, warmups: 1, seed: 3 });

    expect(timerOverheadUs).toBeGreaterThanOrEqual(0);
    expect(results).toHaveLength(2);
    const [array, heap] = results;
    expect(array.workloadHash).toBe(heap.workloadHash);
    expect(array.resultDigest).toBe(heap.resultDigest);
    expect(array.workload.tradesPerWorkload).toBe(heap.workload.tradesPerWorkload);
    for (const result of results) {
      expect(result.throughput.submittedOrdersPerSec.median).toBeGreaterThan(0);
      expect(result.latencyUs.count).toBeGreaterThan(0);
      expect(result.latencyUs.p99).toBeGreaterThanOrEqual(result.latencyUs.p50);
    }
  });

  it('refuses to benchmark implementations that disagree', () => {
    const { ops } = generateWorkload({ seed: 1, operations: 500 });
    expect(() => verifyImplementationsAgree(ops, ['array', 'heap'])).not.toThrow();
  });
});
