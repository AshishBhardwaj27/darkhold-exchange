import { describe, it, expect } from 'vitest';
import { ORDER_STATUS } from '../../../src/modules/matching-engine/index.js';
import { newBook, buy, sell } from '../../helpers/engineFactory.js';

describe('limit orders', () => {
  it('rests in the book when nothing crosses', () => {
    const book = newBook();
    const result = book.submit(buy(100, 10, { id: 'B1' }));

    expect(result.trades).toEqual([]);
    expect(result.order.status).toBe(ORDER_STATUS.OPEN);
    expect(book.snapshot().bids).toEqual([{ price: 100, quantity: 10, orderCount: 1 }]);
    expect(book.checkInvariants()).toEqual([]);
  });

  it('does not match when prices do not cross', () => {
    const book = newBook();
    book.submit(sell(101, 5, { id: 'S1' }));
    const result = book.submit(buy(100, 5, { id: 'B1' }));

    expect(result.trades).toEqual([]);
    const snap = book.snapshot();
    expect(snap.bestBid).toBe(100);
    expect(snap.bestAsk).toBe(101);
    expect(snap.spread).toBe(1);
  });

  it('limit buy executes at the resting sell price (price improvement for the buyer)', () => {
    const book = newBook();
    book.submit(sell(100, 5, { id: 'S1' }));
    const result = book.submit(buy(105, 5, { id: 'B1' }));

    expect(result.trades).toHaveLength(1);
    expect(result.trades[0]).toMatchObject({
      price: 100,
      quantity: 5,
      buyOrderId: 'B1',
      sellOrderId: 'S1',
      takerSide: 'BUY',
    });
    expect(result.order.status).toBe(ORDER_STATUS.FILLED);
    expect(book.snapshot().asks).toEqual([]);
    expect(book.snapshot().bids).toEqual([]);
    expect(book.checkInvariants()).toEqual([]);
  });

  it('limit sell executes at the resting buy price', () => {
    const book = newBook();
    book.submit(buy(100, 5, { id: 'B1' }));
    const result = book.submit(sell(95, 5, { id: 'S1' }));

    expect(result.trades[0]).toMatchObject({
      price: 100,
      quantity: 5,
      buyOrderId: 'B1',
      sellOrderId: 'S1',
      takerSide: 'SELL',
    });
    expect(result.order.status).toBe(ORDER_STATUS.FILLED);
  });

  it('partially filled incoming order rests with its remainder', () => {
    const book = newBook();
    book.submit(sell(100, 5, { id: 'S1' }));
    const result = book.submit(buy(100, 8, { id: 'B1' }));

    expect(result.trades).toHaveLength(1);
    expect(result.order).toMatchObject({
      status: ORDER_STATUS.PARTIALLY_FILLED,
      filledQuantity: 5,
      remainingQuantity: 3,
    });
    expect(book.snapshot().asks).toEqual([]);
    expect(book.snapshot().bids).toEqual([{ price: 100, quantity: 3, orderCount: 1 }]);
    expect(book.checkInvariants()).toEqual([]);
  });

  it('partially filled resting order stays in the book with reduced quantity', () => {
    const book = newBook();
    book.submit(sell(100, 10, { id: 'S1' }));
    const result = book.submit(buy(100, 4, { id: 'B1' }));

    expect(result.orderUpdates.find((o) => o.id === 'S1')).toMatchObject({
      status: ORDER_STATUS.PARTIALLY_FILLED,
      filledQuantity: 4,
    });
    expect(book.snapshot().asks).toEqual([{ price: 100, quantity: 6, orderCount: 1 }]);
    expect(book.checkInvariants()).toEqual([]);
  });

  it('handles multiple partial fills across several resting orders and levels', () => {
    const book = newBook();
    book.submit(sell(100, 3, { id: 'S1' }));
    book.submit(sell(100, 3, { id: 'S2' }));
    book.submit(sell(101, 3, { id: 'S3' }));

    const result = book.submit(buy(101, 8, { id: 'B1' }));

    expect(result.trades.map((t) => [t.makerOrderId, t.price, t.quantity])).toEqual([
      ['S1', 100, 3],
      ['S2', 100, 3],
      ['S3', 101, 2],
    ]);
    expect(result.order.status).toBe(ORDER_STATUS.FILLED);
    expect(book.snapshot().asks).toEqual([{ price: 101, quantity: 1, orderCount: 1 }]);
    expect(book.checkInvariants()).toEqual([]);
  });

  it('price priority: a buyer gets the lowest asks first', () => {
    const book = newBook();
    book.submit(sell(103, 1));
    book.submit(sell(101, 1));
    book.submit(sell(102, 1));

    const result = book.submit(buy(103, 3));
    expect(result.trades.map((t) => t.price)).toEqual([101, 102, 103]);
  });

  it('price priority: a seller gets the highest bids first', () => {
    const book = newBook();
    book.submit(buy(98, 1));
    book.submit(buy(100, 1));
    book.submit(buy(99, 1));

    const result = book.submit(sell(98, 3));
    expect(result.trades.map((t) => t.price)).toEqual([100, 99, 98]);
  });

  it('FIFO: earlier orders at the same price are filled first', () => {
    const book = newBook();
    book.submit(sell(100, 5, { id: 'S1' }));
    book.submit(sell(100, 5, { id: 'S2' }));
    book.submit(sell(100, 5, { id: 'S3' }));

    const result = book.submit(buy(100, 7));
    expect(result.trades.map((t) => [t.makerOrderId, t.quantity])).toEqual([
      ['S1', 5],
      ['S2', 2],
    ]);
    expect(book.snapshot().asks).toEqual([{ price: 100, quantity: 8, orderCount: 2 }]);
  });

  it('a partially filled order keeps its place at the front of the queue', () => {
    const book = newBook();
    book.submit(sell(100, 5, { id: 'S1' }));
    book.submit(sell(100, 5, { id: 'S2' }));

    book.submit(buy(100, 2)); // S1 now has 3 left
    const result = book.submit(buy(100, 4));

    expect(result.trades.map((t) => [t.makerOrderId, t.quantity])).toEqual([
      ['S1', 3],
      ['S2', 1],
    ]);
  });

  it('bookChanges reports the new quantity of every touched level (0 = removed)', () => {
    const book = newBook();
    book.submit(sell(100, 5, { id: 'S1' }));
    const result = book.submit(buy(100, 8, { id: 'B1' }));

    expect(result.bookChanges).toEqual([
      { side: 'SELL', price: 100, quantity: 0, orderCount: 0 },
      { side: 'BUY', price: 100, quantity: 3, orderCount: 1 },
    ]);
  });

  it('trade sequence numbers increase by one across submits', () => {
    const book = newBook();
    book.submit(sell(100, 1));
    book.submit(sell(100, 1));
    const first = book.submit(buy(100, 2));
    book.submit(sell(100, 1));
    const second = book.submit(buy(100, 1));

    expect(first.trades.map((t) => t.sequence)).toEqual([1, 2]);
    expect(second.trades.map((t) => t.sequence)).toEqual([3]);
    expect(book.lastTradeSequence).toBe(3);
  });
});