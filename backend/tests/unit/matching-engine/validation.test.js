import { describe, it, expect } from 'vitest';
import {
  ENGINE_ERROR,
  ORDER_STATUS,
  CANCEL_REASON,
  MatchingEngine,
} from '../../../src/modules/matching-engine/index.js';
import { newBook, buy, sell, marketBuy } from '../../helpers/engineFactory.js';

function codeOf(fn) {
  try {
    fn();
  } catch (err) {
    return err.code;
  }
  return null;
}

describe('order validation', () => {
  const invalidCases = [
    ['a missing id', { id: undefined }],
    ['an empty id', { id: '' }],
    ['a numeric id', { id: 5 }],
    ['a missing userId', { userId: undefined }],
    ['an unknown side', { side: 'HOLD' }],
    ['an unknown type', { type: 'STOP' }],
    ['a limit order without a price', { price: null }],
    ['a fractional price', { price: 100.5 }],
    ['a zero price', { price: 0 }],
    ['a negative price', { price: -5 }],
    ['a string price', { price: '100' }],
    ['a zero quantity', { quantity: 0 }],
    ['a fractional quantity', { quantity: 1.5 }],
    ['a string quantity', { quantity: '5' }],
    ['a NaN quantity', { quantity: NaN }],
    ['a price x quantity that overflows', { price: 2 ** 40, quantity: 2 ** 20 }],
    ['a new order that is already partly filled', { filledQuantity: 1 }],
    ['a negative sequence', { sequence: -1 }],
  ];

  it.each(invalidCases)('rejects %s and leaves the book untouched', (_name, override) => {
    const book = newBook();
    expect(codeOf(() => book.submit(buy(100, 5, override)))).toBe(ENGINE_ERROR.INVALID_ORDER);
    expect(book.snapshot().bids).toEqual([]);
    expect(book.checkInvariants()).toEqual([]);
  });

  it('rejects non-object input', () => {
    const book = newBook();
    expect(codeOf(() => book.submit(null))).toBe(ENGINE_ERROR.INVALID_ORDER);
    expect(codeOf(() => book.submit('order'))).toBe(ENGINE_ERROR.INVALID_ORDER);
  });

  it('rejects a market order that carries a price', () => {
    const book = newBook();
    expect(codeOf(() => book.submit(marketBuy(5, { price: 100 })))).toBe(ENGINE_ERROR.INVALID_ORDER);
    expect(codeOf(() => book.submit(marketBuy(5, { price: 0 })))).toBe(ENGINE_ERROR.INVALID_ORDER);
  });

  it('rejects an order id that is already active, without changing the book', () => {
    const book = newBook();
    book.submit(buy(100, 5, { id: 'DUP' }));
    const before = book.snapshot();

    expect(codeOf(() => book.submit(buy(101, 9, { id: 'DUP' })))).toBe(ENGINE_ERROR.DUPLICATE_ORDER);
    expect(book.snapshot()).toEqual(before);
    expect(book.checkInvariants()).toEqual([]);
  });

  it('rejects an order for a different instrument', () => {
    const book = newBook();
    expect(codeOf(() => book.submit(buy(100, 5, { instrumentId: 'OTHER' })))).toBe(
      ENGINE_ERROR.WRONG_INSTRUMENT
    );
  });
});

describe('self-trade prevention', () => {
  it('cancels the incoming order instead of matching the same user', () => {
    const book = newBook();
    book.submit(sell(100, 5, { id: 'S1', userId: 'alice' }));

    const result = book.submit(buy(100, 5, { id: 'B1', userId: 'alice' }));

    expect(result.trades).toEqual([]);
    expect(result.order).toMatchObject({
      status: ORDER_STATUS.CANCELLED,
      cancelReason: CANCEL_REASON.SELF_TRADE_PREVENTED,
    });
    expect(book.getOrder('B1')).toBeNull();
    expect(book.getOrder('S1')).not.toBeNull(); // the resting order is untouched
    expect(book.checkInvariants()).toEqual([]);
  });

  it('keeps trades made with other users before the self-match, then cancels the rest', () => {
    const book = newBook();
    book.submit(sell(100, 2, { id: 'SX', userId: 'bob' }));
    book.submit(sell(100, 5, { id: 'SA', userId: 'alice' }));

    const result = book.submit(buy(100, 4, { id: 'B1', userId: 'alice' }));

    expect(result.trades).toHaveLength(1);
    expect(result.trades[0]).toMatchObject({ makerOrderId: 'SX', quantity: 2 });
    expect(result.order).toMatchObject({
      status: ORDER_STATUS.CANCELLED,
      cancelReason: CANCEL_REASON.SELF_TRADE_PREVENTED,
      filledQuantity: 2,
    });
    expect(book.snapshot().asks).toEqual([{ price: 100, quantity: 5, orderCount: 1 }]);
  });
});

describe('MatchingEngine registry', () => {
  it('routes orders to the right book and rejects unknown instruments', () => {
    const engine = new MatchingEngine();
    engine.registerInstrument('INS-1');

    const result = engine.submit(buy(100, 5, { id: 'B1' }));
    expect(result.order.status).toBe(ORDER_STATUS.OPEN);
    expect(engine.snapshot('INS-1').bestBid).toBe(100);

    expect(codeOf(() => engine.submit(buy(100, 5, { instrumentId: 'NOPE' })))).toBe(
      ENGINE_ERROR.UNKNOWN_INSTRUMENT
    );
    expect(codeOf(() => engine.registerInstrument('INS-1'))).toBe(ENGINE_ERROR.DUPLICATE_INSTRUMENT);
  });
});