import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { resetAllMarkets } from '../../src/modules/orders/marketState.js';
import { connectTestDb, clearDb, disconnectTestDb } from '../helpers/db.js';
import { createMarket, createTrader, makeClient, sellLimit, buyLimit } from '../helpers/market.js';

const app = createApp();
const { place, cancel } = makeClient(app);
const orders = (trader, query = '') => request(app).get(`/api/v1/orders${query}`).set(trader.headers);
const trades = (trader, query = '') => request(app).get(`/api/v1/trades/mine${query}`).set(trader.headers);
const ids = (res) => res.body.items.map((item) => item.id);

beforeAll(connectTestDb);
beforeEach(async () => {
  await clearDb();
  resetAllMarkets();
});
afterAll(disconnectTestDb);

// seller: order A (partly filled) and order B (cancelled). buyer: one filled order.
async function scenario() {
  const { instrument } = await createMarket();
  const seller = await createTrader({ instrument, units: 4 });
  const buyer = await createTrader({ funds: 2_000_000 });

  const a = await place(seller, sellLimit(instrument, 200_000, 2));
  const b = await place(seller, sellLimit(instrument, 210_000, 1));
  await cancel(seller, b.body.order.id);
  const buy = await place(buyer, buyLimit(instrument, 200_000, 1)); // fills 1 of A

  return { instrument, seller, buyer, a: a.body.order.id, b: b.body.order.id, buy: buy.body.order.id };
}

describe('GET /orders', () => {
  it('requires login', async () => {
    expect((await request(app).get('/api/v1/orders')).status).toBe(401);
    expect((await request(app).get('/api/v1/trades/mine')).status).toBe(401);
  });

  it('lists my orders newest first with the instrument and the value filled so far', async () => {
    const s = await scenario();
    const res = await orders(s.seller);

    expect(res.status).toBe(200);
    expect(ids(res)).toEqual([s.b, s.a]);
    expect(res.body.items[1]).toMatchObject({
      status: 'PARTIALLY_FILLED',
      filledQuantity: 1,
      filledValuePaise: 200_000,
      instrument: { code: s.instrument.code },
    });
    expect(res.body.items[0]).toMatchObject({ status: 'CANCELLED', filledValuePaise: 0 });
    expect(res.body.nextCursor).toBeNull();
  });

  it('view=open and view=history split active orders from finished ones', async () => {
    const s = await scenario();

    expect(ids(await orders(s.seller, '?view=open'))).toEqual([s.a]);
    expect(ids(await orders(s.seller, '?view=history'))).toEqual([s.b]);
    expect(ids(await orders(s.buyer, '?view=open'))).toEqual([]);
    expect(ids(await orders(s.buyer, '?view=history'))).toEqual([s.buy]);
  });

  it('filters by status, side and instrument; impossible combinations match nothing', async () => {
    const s = await scenario();
    const other = await createMarket();

    expect(ids(await orders(s.seller, '?status=CANCELLED'))).toEqual([s.b]);
    expect(ids(await orders(s.seller, '?side=SELL'))).toHaveLength(2);
    expect(ids(await orders(s.seller, '?side=BUY'))).toEqual([]);
    expect(ids(await orders(s.seller, '?view=open&status=FILLED'))).toEqual([]);
    expect(ids(await orders(s.seller, `?instrumentId=${s.instrument._id}`))).toHaveLength(2);
    expect(ids(await orders(s.seller, `?instrumentId=${other.instrument._id}`))).toEqual([]);
  });

  it("never shows anyone else's orders", async () => {
    const s = await scenario();
    const res = await orders(s.buyer);
    expect(ids(res)).toEqual([s.buy]);
  });

  it('reports the exact value of a fill made at several prices', async () => {
    const { instrument } = await createMarket();
    const s1 = await createTrader({ instrument, units: 1 });
    const s2 = await createTrader({ instrument, units: 1 });
    const buyer = await createTrader({ funds: 2_000_000 });
    await place(s1, sellLimit(instrument, 200_000, 1));
    await place(s2, sellLimit(instrument, 205_000, 1));

    const bought = await place(buyer, buyLimit(instrument, 210_000, 2));
    const res = await orders(buyer, '?view=history');

    expect(ids(res)).toEqual([bought.body.order.id]);
    expect(res.body.items[0]).toMatchObject({ filledQuantity: 2, filledValuePaise: 405_000 });
  });

  it('paginates without repeating or skipping orders', async () => {
    const { instrument } = await createMarket();
    const buyer = await createTrader({ funds: 5_000_000 });
    for (let i = 0; i < 5; i += 1) await place(buyer, buyLimit(instrument, 100_000 + i * 10_000, 1));

    const seen = [];
    let cursor = null;
    for (let page = 0; page < 3; page += 1) {
      const res = await orders(buyer, `?limit=2${cursor ? `&cursor=${cursor}` : ''}`);
      seen.push(...ids(res));
      cursor = res.body.nextCursor;
    }
    expect(seen).toHaveLength(5);
    expect(new Set(seen).size).toBe(5);
    expect(cursor).toBeNull();
  });

  it('rejects bad query parameters', async () => {
    const s = await scenario();
    for (const query of ['?view=everything', '?status=NOPE', '?side=HOLD', '?limit=0', '?limit=500', '?cursor=xyz', '?userId=1']) {
      expect((await orders(s.seller, query)).status, query).toBe(400);
    }
  });
});

describe('GET /trades/mine', () => {
  it('shows each user their own side of a trade without revealing the counterparty', async () => {
    const s = await scenario();

    const bought = await trades(s.buyer);
    expect(bought.status).toBe(200);
    expect(bought.body.items).toHaveLength(1);
    expect(bought.body.items[0]).toMatchObject({
      side: 'BUY',
      role: 'TAKER',
      orderId: s.buy,
      pricePaise: 200_000,
      quantity: 1,
      totalPaise: 200_000,
      source: 'REAL',
      instrument: { code: s.instrument.code },
    });

    const sold = await trades(s.seller);
    expect(sold.body.items[0]).toMatchObject({ side: 'SELL', role: 'MAKER', orderId: s.a });

    for (const item of [...bought.body.items, ...sold.body.items]) {
      expect(item).not.toHaveProperty('buyerId');
      expect(item).not.toHaveProperty('sellerId');
    }
  });

  it('filters by side and instrument, and users without trades see nothing', async () => {
    const s = await scenario();
    const bystander = await createTrader({ funds: 1_000 });

    expect((await trades(s.buyer, '?side=SELL')).body.items).toEqual([]);
    expect((await trades(s.buyer, '?side=BUY')).body.items).toHaveLength(1);
    expect((await trades(s.buyer, `?instrumentId=${s.instrument._id}`)).body.items).toHaveLength(1);
    expect((await trades(s.buyer, `?instrumentId=${'a'.repeat(24)}`)).body.items).toEqual([]);
    expect((await trades(bystander)).body.items).toEqual([]);
  });

  it('paginates trades newest first', async () => {
    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 5 });
    const buyer = await createTrader({ funds: 5_000_000 });
    await place(seller, sellLimit(instrument, 200_000, 5));
    for (let i = 0; i < 3; i += 1) await place(buyer, buyLimit(instrument, 200_000, 1));

    const page1 = await trades(buyer, '?limit=2');
    expect(page1.body.items.map((t) => t.sequence)).toEqual([3, 2]);
    const page2 = await trades(buyer, `?limit=2&cursor=${page1.body.nextCursor}`);
    expect(page2.body.items.map((t) => t.sequence)).toEqual([1]);
    expect(page2.body.nextCursor).toBeNull();
  });

  it('rejects bad query parameters', async () => {
    const s = await scenario();
    for (const query of ['?side=HOLD', '?limit=0', '?cursor=xyz', '?foo=1']) {
      expect((await trades(s.buyer, query)).status, query).toBe(400);
    }
  });
});