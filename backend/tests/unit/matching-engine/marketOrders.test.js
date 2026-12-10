import { describe, it, expect } from 'vitest';
import { ORDER_STATUS, CANCEL_REASON } from '../../../src/modules/matching-engine/index.js';
import { newBook, buy, sell, marketBuy, marketSell } from '../../helpers/engineFactory.js';

describe('market orders', () => {
  it('market buy walks up the ask levels', () => {
    const book = newBook();
    book.submit(sell(100, 2, { id: 'S1' }));
    book.submit(sell(101, 3, { id: 'S2' }));

    const result = book.submit(marketBuy(4, { id: 'M1' }));

    expect(result.trades.map((t) => [t.price, t.quantity])).toEqual([
      [100, 2],
      [101, 2],
    ]);
    expect(result.order.status).toBe(ORDER_STATUS.FILLED);
    expect(book.snapshot().asks).toEqual([{ price: 101, quantity: 1, orderCount: 1 }]);
    expect(book.checkInvariants()).toEqual([]);
  });

  it('market sell walks down the bid levels', () => {
    const book = newBook();
    book.submit(buy(100, 2));
    book.submit(buy(99, 3));

    const result = book.submit(marketSell(4));

    expect(result.trades.map((t) => [t.price, t.quantity])).toEqual([
      [100, 2],
      [99, 2],
    ]);
    expect(book.snapshot().bids).toEqual([{ price: 99, quantity: 1, orderCount: 1 }]);
  });

  it('respects FIFO within a level', () => {
    const book = newBook();
    book.submit(sell(100, 2, { id: 'S1' }));
    book.submit(sell(100, 2, { id: 'S2' }));

    const result = book.submit(marketBuy(3));
    expect(result.trades.map((t) => [t.makerOrderId, t.quantity])).toEqual([
      ['S1', 2],
      ['S2', 1],
    ]);
  });

  it('cancels the unfilled remainder instead of resting it', () => {
    const book = newBook();
    book.submit(sell(100, 2));

    const result = book.submit(marketBuy(5, { id: 'M1' }));

    expect(result.order).toMatchObject({
      status: ORDER_STATUS.CANCELLED,
      cancelReason: CANCEL_REASON.UNFILLED_MARKET_REMAINDER,
      filledQuantity: 2,
      remainingQuantity: 3,
    });
    expect(book.getOrder('M1')).toBeNull();
    expect(book.snapshot().bids).toEqual([]);
    expect(book.snapshot().asks).toEqual([]);
    expect(book.checkInvariants()).toEqual([]);
  });

  it('a market order into an empty book is cancelled with no trades', () => {
    const book = newBook();
    const result = book.submit(marketSell(5, { id: 'M1' }));

    expect(result.trades).toEqual([]);
    expect(result.order).toMatchObject({
      status: ORDER_STATUS.CANCELLED,
      filledQuantity: 0,
      cancelReason: CANCEL_REASON.UNFILLED_MARKET_REMAINDER,
    });
  });

  it('market orders can partially fill a resting order', () => {
    const book = newBook();
    book.submit(buy(100, 10, { id: 'B1' }));

    book.submit(marketSell(3));
    expect(book.getOrder('B1')).toMatchObject({
      status: ORDER_STATUS.PARTIALLY_FILLED,
      remainingQuantity: 7,
    });
  });
});