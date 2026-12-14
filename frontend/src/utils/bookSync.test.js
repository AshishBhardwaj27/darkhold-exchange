import { describe, it, expect } from 'vitest';
import { createBook, checkUpdate, applyUpdate, toLadder, isRunningLow, SNAPSHOT_DEPTH } from './bookSync.js';
import { buildDepthSeries } from './depth.js';

const snapshot = {
  epoch: 'e1',
  seq: 3,
  status: 'ACTIVE',
  bids: [{ price: 190_000, quantity: 2, orderCount: 1 }, { price: 180_000, quantity: 3, orderCount: 2 }],
  asks: [{ price: 220_000, quantity: 1, orderCount: 1 }, { price: 230_000, quantity: 4, orderCount: 1 }],
};
const update = (seq, changes, epoch = 'e1') => ({ epoch, seq, changes });

describe('order book ladder', () => {
  it('sorts best-first, adds running totals and finds the spread', () => {
    const ladder = toLadder(createBook(snapshot));
    expect(ladder.bids.map((l) => [l.price, l.cumulative])).toEqual([[190_000, 2], [180_000, 5]]);
    expect(ladder.asks.map((l) => [l.price, l.cumulative])).toEqual([[220_000, 1], [230_000, 5]]);
    expect(ladder).toMatchObject({ bestBid: 190_000, bestAsk: 220_000, spread: 30_000 });
  });

  it('has no spread when a side is empty', () => {
    const ladder = toLadder(createBook({ ...snapshot, bids: [] }));
    expect(ladder).toMatchObject({ bestBid: null, spread: null });
  });
});

describe('checkUpdate', () => {
  const book = createBook(snapshot);

  it('applies the next update, ignores stale ones, and asks for a resync on a gap or a new epoch', () => {
    expect(checkUpdate(book, update(4, []))).toBe('apply');
    expect(checkUpdate(book, update(3, []))).toBe('ignore');
    expect(checkUpdate(book, update(2, []))).toBe('ignore');
    expect(checkUpdate(book, update(5, []))).toBe('resync');
    expect(checkUpdate(book, update(4, [], 'e2'))).toBe('resync');
  });
});

describe('applyUpdate', () => {
  it('replaces levels with absolute values and removes levels with quantity 0', () => {
    const book = createBook(snapshot);
    const next = applyUpdate(book, update(4, [
      { side: 'SELL', price: 220_000, quantity: 7, orderCount: 2 }, // replaced
      { side: 'BUY', price: 180_000, quantity: 0, orderCount: 0 }, // removed
      { side: 'BUY', price: 185_000, quantity: 1, orderCount: 1 }, // added
    ]));

    const ladder = toLadder(next);
    expect(next.seq).toBe(4);
    expect(ladder.asks[0]).toMatchObject({ price: 220_000, quantity: 7, orderCount: 2 });
    expect(ladder.bids.map((l) => l.price)).toEqual([190_000, 185_000]);
  });

  it('applying the same absolute change twice is harmless', () => {
    const change = update(4, [{ side: 'SELL', price: 220_000, quantity: 7, orderCount: 2 }]);
    const once = applyUpdate(createBook(snapshot), change);
    const twice = applyUpdate(once, { ...change, seq: 5 });
    expect(toLadder(twice).asks).toEqual(toLadder(once).asks);
  });

  it('never modifies the book it was given', () => {
    const book = createBook(snapshot);
    applyUpdate(book, update(4, [{ side: 'SELL', price: 220_000, quantity: 0, orderCount: 0 }]));
    expect(book.seq).toBe(3);
    expect(book.asks.has(220_000)).toBe(true);
  });
});

describe('isRunningLow', () => {
  it('only matters when the snapshot was cut off at the server depth', () => {
    expect(isRunningLow(createBook(snapshot))).toBe(false); // small book: we know everything

    const full = Array.from({ length: SNAPSHOT_DEPTH }, (_, i) => ({ price: 200_000 + i * 100, quantity: 1, orderCount: 1 }));
    const book = createBook({ ...snapshot, asks: full });
    expect(isRunningLow(book)).toBe(false);

    let shrunk = book;
    for (let i = 0; i < 13; i += 1) {
      shrunk = applyUpdate(shrunk, update(shrunk.seq + 1, [{ side: 'SELL', price: full[i].price, quantity: 0, orderCount: 0 }]));
    }
    expect(isRunningLow(shrunk)).toBe(true);
  });
});

describe('buildDepthSeries', () => {
  it('lists bids then asks in ascending price order with cumulative values', () => {
    const series = buildDepthSeries(toLadder(createBook(snapshot)));
    expect(series.map((p) => p.price)).toEqual([180_000, 190_000, 220_000, 230_000]);
    expect(series[0]).toEqual({ price: 180_000, bid: 5, ask: null });
    expect(series[3]).toEqual({ price: 230_000, bid: null, ask: 5 });
  });

  it('is empty without a ladder', () => {
    expect(buildDepthSeries(null)).toEqual([]);
  });
});