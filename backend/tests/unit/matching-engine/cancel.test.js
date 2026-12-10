import { describe, it, expect } from 'vitest';
import {
  ORDER_STATUS,
  CANCEL_REASON,
  ENGINE_ERROR,
} from '../../../src/modules/matching-engine/index.js';
import { newBook, buy, sell } from '../../helpers/engineFactory.js';

function codeOf(fn) {
  try {
    fn();
  } catch (err) {
    return err.code;
  }
  return null;
}

describe('cancellation', () => {
  it('removes a resting order and its now-empty price level', () => {
    const book = newBook();
    book.submit(buy(100, 5, { id: 'B1' }));

    const result = book.cancel('B1');

    expect(result.order).toMatchObject({
      status: ORDER_STATUS.CANCELLED,
      cancelReason: CANCEL_REASON.USER_REQUESTED,
    });
    expect(result.bookChanges).toEqual([{ side: 'BUY', price: 100, quantity: 0, orderCount: 0 }]);
    expect(book.getOrder('B1')).toBeNull();
    expect(book.snapshot().bids).toEqual([]);
    expect(book.checkInvariants()).toEqual([]);
  });

  it('reduces the aggregated level quantity when one of several orders is cancelled', () => {
    const book = newBook();
    book.submit(sell(100, 4, { id: 'S1' }));
    book.submit(sell(100, 6, { id: 'S2' }));

    const result = book.cancel('S1');

    expect(result.bookChanges).toEqual([{ side: 'SELL', price: 100, quantity: 6, orderCount: 1 }]);
  });

  it('cancelling the middle of a queue keeps FIFO order for the others', () => {
    const book = newBook();
    book.submit(sell(100, 1, { id: 'S1' }));
    book.submit(sell(100, 1, { id: 'S2' }));
    book.submit(sell(100, 1, { id: 'S3' }));

    book.cancel('S2');
    expect(book.checkInvariants()).toEqual([]);

    const result = book.submit(buy(100, 2));
    expect(result.trades.map((t) => t.makerOrderId)).toEqual(['S1', 'S3']);
  });

  it('cancelling a partially filled order keeps its filled quantity', () => {
    const book = newBook();
    book.submit(sell(100, 5, { id: 'S1' }));
    book.submit(buy(100, 2));

    const result = book.cancel('S1');

    expect(result.order).toMatchObject({
      status: ORDER_STATUS.CANCELLED,
      filledQuantity: 2,
      remainingQuantity: 3,
    });
    expect(book.snapshot().asks).toEqual([]);
  });

  it('a cancelled order can no longer be matched', () => {
    const book = newBook();
    book.submit(buy(100, 5, { id: 'B1' }));
    book.cancel('B1');

    const result = book.submit(sell(100, 5));
    expect(result.trades).toEqual([]);
    expect(book.snapshot().asks).toEqual([{ price: 100, quantity: 5, orderCount: 1 }]);
  });

  it('cancelling an unknown order throws ORDER_NOT_FOUND', () => {
    const book = newBook();
    expect(codeOf(() => book.cancel('nope'))).toBe(ENGINE_ERROR.ORDER_NOT_FOUND);
  });

  it('cancelling twice throws ORDER_NOT_FOUND the second time', () => {
    const book = newBook();
    book.submit(buy(100, 5, { id: 'B1' }));
    book.cancel('B1');
    expect(codeOf(() => book.cancel('B1'))).toBe(ENGINE_ERROR.ORDER_NOT_FOUND);
  });

  it('cannot cancel an order that is already fully filled', () => {
    const book = newBook();
    book.submit(sell(100, 5, { id: 'S1' }));
    book.submit(buy(100, 5));
    expect(codeOf(() => book.cancel('S1'))).toBe(ENGINE_ERROR.ORDER_NOT_FOUND);
  });
});