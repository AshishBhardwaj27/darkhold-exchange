import { describe, it, expect } from 'vitest';
import { ENGINE_ERROR } from '../../../src/modules/matching-engine/index.js';
import {
  newBook,
  buy,
  sell,
  marketBuy,
  runRandomWorkload,
} from '../../helpers/engineFactory.js';

function codeOf(fn) {
  try {
    fn();
  } catch (err) {
    return err.code;
  }
  return null;
}

describe('rebuilding a book from persisted resting orders', () => {
  it('produces an identical book, including FIFO order', () => {
    const original = newBook();
    runRandomWorkload(original, { seed: 7, operations: 3000 });

    // This is what the database will hold: resting orders ordered by sequence.
    const persisted = original.restingOrders().sort((a, b) => a.sequence - b.sequence);

    const rebuilt = newBook({ lastTradeSequence: original.lastTradeSequence });
    for (const order of persisted) rebuilt.loadResting(order);

    expect(rebuilt.checkInvariants()).toEqual([]);
    expect(rebuilt.restingOrders()).toEqual(original.restingOrders());
    expect(rebuilt.snapshot(Number.MAX_SAFE_INTEGER)).toEqual(
      original.snapshot(Number.MAX_SAFE_INTEGER)
    );
  });

  it('behaves identically to the original after the rebuild', () => {
    const original = newBook();
    runRandomWorkload(original, { seed: 11, operations: 2000 });

    const rebuilt = newBook({ lastTradeSequence: original.lastTradeSequence });
    original
      .restingOrders()
      .sort((a, b) => a.sequence - b.sequence)
      .forEach((order) => rebuilt.loadResting(order));

    const probe = marketBuy(500, { userId: 'probe-user' });
    expect(rebuilt.submit(probe)).toEqual(original.submit(probe));
    expect(rebuilt.restingOrders()).toEqual(original.restingOrders());
  });

  it('loadResting refuses market orders, completed orders and duplicates', () => {
    const book = newBook();
    expect(codeOf(() => book.loadResting(marketBuy(5)))).toBe(ENGINE_ERROR.INVALID_ORDER);
    expect(codeOf(() => book.loadResting(buy(100, 5, { filledQuantity: 5 })))).toBe(
      ENGINE_ERROR.INVALID_ORDER
    );

    book.loadResting(buy(100, 5, { id: 'B1', filledQuantity: 2 }));
    expect(book.getOrder('B1')).toMatchObject({ remainingQuantity: 3, status: 'PARTIALLY_FILLED' });
    expect(codeOf(() => book.loadResting(buy(100, 5, { id: 'B1' })))).toBe(
      ENGINE_ERROR.DUPLICATE_ORDER
    );
  });

  it('checkInvariants detects a crossed book (used to verify recovery data)', () => {
    const book = newBook();
    book.loadResting(buy(100, 5));
    book.loadResting(sell(99, 5));

    const problems = book.checkInvariants();
    expect(problems.some((p) => p.includes('crossed'))).toBe(true);
  });
});