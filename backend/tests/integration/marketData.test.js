import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import mongoose from 'mongoose';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { Trade } from '../../src/modules/orders/trade.model.js';
import { ROLE } from '../../src/modules/users/user.constants.js';
import { resetAllMarkets } from '../../src/modules/orders/marketState.js';
import { connectTestDb, clearDb, disconnectTestDb } from '../helpers/db.js';
import { createUserDirect, tokenFor, bearer } from '../helpers/auth.js';
import { createMarket, createTrader, makeClient, sellLimit, buyLimit } from '../helpers/market.js';

const app = createApp();
const { place } = makeClient(app);
const get = (path, headers = {}) => request(app).get(`/api/v1${path}`).set(headers);
const hoursAgo = (hours) => new Date(Date.now() - hours * 3_600_000);

beforeAll(connectTestDb);
beforeEach(async () => {
  await clearDb();
  resetAllMarkets();
});
afterAll(disconnectTestDb);

// Writes a trade straight into the database (for old or simulated trades the exchange would not produce).
async function insertTrade({ instrument, sequence, pricePaise, quantity = 1, executedAt = new Date(), source = 'REAL' }) {
  const id = () => new mongoose.Types.ObjectId();
  await Trade.collection.insertOne({
    instrumentId: instrument._id, sequence, pricePaise, quantity,
    buyOrderId: id(), sellOrderId: id(), buyerId: id(), sellerId: id(), takerOrderId: id(),
    takerSide: 'BUY', unitIds: [], ledgerTxnId: id(), source, executedAt,
  });
}

// Two real trades: 1 ticket at ₹2,000, then 2 tickets at ₹2,100.
async function tradedMarket() {
  const { instrument } = await createMarket();
  const seller = await createTrader({ instrument, units: 5 });
  const buyer = await createTrader({ funds: 5_000_000 });
  await place(seller, sellLimit(instrument, 200_000, 1));
  await place(buyer, buyLimit(instrument, 200_000, 1));
  await place(seller, sellLimit(instrument, 210_000, 2));
  await place(buyer, buyLimit(instrument, 210_000, 2));
  return { instrument, seller, buyer };
}

describe('GET /markets/:id/ticker', () => {
  it('is empty for a market that has never traded', async () => {
    const { instrument } = await createMarket();
    const res = await get(`/markets/${instrument._id}/ticker`);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      basis: 'REAL_TRADES', lastPricePaise: null, high24hPaise: null, low24hPaise: null,
      volume24hUnits: 0, trades24h: 0, change24hBps: null, bestBidPaise: null, bestAskPaise: null,
    });
  });

  it('reports last price, 24h high/low/volume and the change', async () => {
    const { instrument } = await tradedMarket();
    const res = await get(`/markets/${instrument._id}/ticker`);

    expect(res.body).toMatchObject({
      lastPricePaise: 210_000,
      open24hPaise: 200_000,
      high24hPaise: 210_000,
      low24hPaise: 200_000,
      volume24hUnits: 3,
      volume24hValuePaise: 620_000, // 1 x 2,000 + 2 x 2,100
      trades24h: 2,
      change24hPaise: 10_000,
      change24hBps: 500, // +5.00%
    });
  });

  it('includes the best bid and ask from the live book', async () => {
    const { instrument, seller, buyer } = await tradedMarket();
    await place(seller, sellLimit(instrument, 225_000, 1));
    await place(buyer, buyLimit(instrument, 190_000, 1));

    const res = await get(`/markets/${instrument._id}/ticker`);
    expect(res.body).toMatchObject({ bestBidPaise: 190_000, bestAskPaise: 225_000, spreadPaise: 35_000 });
  });

  it('keeps the last price but excludes trades older than 24 hours from the statistics', async () => {
    const { instrument } = await createMarket();
    await insertTrade({ instrument, sequence: 1, pricePaise: 150_000, quantity: 4, executedAt: hoursAgo(30) });

    const old = await get(`/markets/${instrument._id}/ticker`);
    expect(old.body).toMatchObject({
      lastPricePaise: 150_000, high24hPaise: null, low24hPaise: null,
      volume24hUnits: 0, change24hPaise: null, change24hBps: null,
    });

    const seller = await createTrader({ instrument, units: 1 });
    const buyer = await createTrader({ funds: 1_000_000 });
    await place(seller, sellLimit(instrument, 200_000, 1));
    await place(buyer, buyLimit(instrument, 200_000, 1));

    const fresh = await get(`/markets/${instrument._id}/ticker`);
    expect(fresh.body).toMatchObject({ lastPricePaise: 200_000, open24hPaise: 200_000, volume24hUnits: 1, trades24h: 1 });
  });

  it('ignores simulated trades in the statistics', async () => {
    const { instrument } = await tradedMarket();
    await insertTrade({ instrument, sequence: 99, pricePaise: 999_900, quantity: 50, source: 'SIMULATED' });

    const res = await get(`/markets/${instrument._id}/ticker`);
    expect(res.body).toMatchObject({ lastPricePaise: 210_000, high24hPaise: 210_000, volume24hUnits: 3 });
  });

  it('404s for unknown markets and 400s for malformed ids', async () => {
    expect((await get(`/markets/${'a'.repeat(24)}/ticker`)).status).toBe(404);
    expect((await get('/markets/nope/ticker')).status).toBe(400);
  });
});

describe('GET /markets/:id/trades', () => {
  it('lists recent trades newest first without revealing who traded', async () => {
    const { instrument } = await tradedMarket();
    const res = await get(`/markets/${instrument._id}/trades`);

    expect(res.status).toBe(200);
    expect(res.body.items.map((t) => [t.sequence, t.pricePaise, t.quantity])).toEqual([
      [2, 210_000, 2],
      [1, 200_000, 1],
    ]);
    expect(res.body.items[0]).toMatchObject({ takerSide: 'BUY', source: 'REAL' });
    for (const trade of res.body.items) {
      for (const secret of ['buyerId', 'sellerId', 'buyOrderId', 'sellOrderId', 'unitIds']) {
        expect(trade).not.toHaveProperty(secret);
      }
    }
  });

  it('labels simulated trades instead of hiding them', async () => {
    const { instrument } = await createMarket();
    await insertTrade({ instrument, sequence: 1, pricePaise: 200_000, source: 'SIMULATED' });

    const res = await get(`/markets/${instrument._id}/trades`);
    expect(res.body.items[0].source).toBe('SIMULATED');
  });

  it('paginates with a sequence cursor', async () => {
    const { instrument } = await createMarket();
    for (let sequence = 1; sequence <= 5; sequence += 1) await insertTrade({ instrument, sequence, pricePaise: 200_000 });

    const page1 = await get(`/markets/${instrument._id}/trades?limit=2`);
    expect(page1.body.items.map((t) => t.sequence)).toEqual([5, 4]);
    expect(page1.body.nextCursor).toBe(4);

    const page2 = await get(`/markets/${instrument._id}/trades?limit=2&cursor=4`);
    expect(page2.body.items.map((t) => t.sequence)).toEqual([3, 2]);

    const page3 = await get(`/markets/${instrument._id}/trades?limit=2&cursor=2`);
    expect(page3.body.items.map((t) => t.sequence)).toEqual([1]);
    expect(page3.body.nextCursor).toBeNull();
  });

  it('validates input', async () => {
    const { instrument } = await createMarket();
    for (const query of ['?limit=0', '?limit=500', '?cursor=abc', '?cursor=0', '?foo=1']) {
      expect((await get(`/markets/${instrument._id}/trades${query}`)).status, query).toBe(400);
    }
    expect((await get(`/markets/${'a'.repeat(24)}/trades`)).status).toBe(404);
  });
});

describe('GET /markets/:id/depth and /book', () => {
  it('gives cumulative quantities for both sides, best price first', async () => {
    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 6 });
    const buyer = await createTrader({ funds: 5_000_000 });
    await place(seller, sellLimit(instrument, 220_000, 2));
    await place(seller, sellLimit(instrument, 230_000, 3));
    await place(buyer, buyLimit(instrument, 190_000, 1));
    await place(buyer, buyLimit(instrument, 180_000, 4));

    const res = await get(`/markets/${instrument._id}/depth`);
    expect(res.status).toBe(200);
    expect(res.body.asks).toEqual([
      { price: 220_000, quantity: 2, cumulativeQuantity: 2 },
      { price: 230_000, quantity: 3, cumulativeQuantity: 5 },
    ]);
    expect(res.body.bids).toEqual([
      { price: 190_000, quantity: 1, cumulativeQuantity: 1 },
      { price: 180_000, quantity: 4, cumulativeQuantity: 5 },
    ]);
    expect(res.body).toMatchObject({ bestBid: 190_000, bestAsk: 220_000, spread: 30_000 });
    expect((await get(`/markets/${instrument._id}/depth?levels=0`)).status).toBe(400);
  });

  it('the book carries an epoch and a sequence number that counts book changes', async () => {
    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 3 });
    const before = await get(`/markets/${instrument._id}/book`);
    expect(before.body.seq).toBe(0);

    await place(seller, sellLimit(instrument, 220_000, 1));
    await place(seller, sellLimit(instrument, 221_000, 1));
    const after = await get(`/markets/${instrument._id}/book`);
    expect(after.body.seq).toBe(2);
    expect(after.body.epoch).toBe(before.body.epoch);

    resetAllMarkets(); // the book is rebuilt (a "restart")
    const rebuilt = await get(`/markets/${instrument._id}/book`);
    expect(rebuilt.body.epoch).not.toBe(before.body.epoch);
    expect(rebuilt.body.seq).toBe(0);
    expect(rebuilt.body.asks).toHaveLength(2); // same content: rebuilt from the database
  });
});

describe('GET /markets/summary', () => {
  it('has one row per market, with statistics where there are trades', async () => {
    const { instrument } = await tradedMarket();
    const quiet = (await createMarket()).instrument;

    const res = await get('/markets/summary');
    expect(res.status).toBe(200);
    expect(res.body.basis).toBe('REAL_TRADES');

    const traded = res.body.items.find((i) => i.instrumentId === String(instrument._id));
    expect(traded).toMatchObject({
      lastPricePaise: 210_000, high24hPaise: 210_000, low24hPaise: 200_000, volume24hUnits: 3, change24hBps: 500,
    });
    const idle = res.body.items.find((i) => i.instrumentId === String(quiet._id));
    expect(idle).toMatchObject({ lastPricePaise: null, volume24hUnits: 0, change24hBps: null });
  });
});

describe('GET /analytics/volume', () => {
  it('is admin-only', async () => {
    const user = await createUserDirect();
    expect((await get('/analytics/volume')).status).toBe(401);
    expect((await get('/analytics/volume', bearer(tokenFor(user)))).status).toBe(403);
  });

  it('adds up real trades by day and by market and ignores simulated ones', async () => {
    const { instrument } = await tradedMarket();
    await insertTrade({ instrument, sequence: 99, pricePaise: 999_900, quantity: 50, source: 'SIMULATED' });
    const admin = bearer(tokenFor(await createUserDirect({ role: ROLE.ADMIN })));

    const res = await get('/analytics/volume', admin);
    expect(res.status).toBe(200);
    expect(res.body.totals).toEqual({ trades: 2, units: 3, valuePaise: 620_000 });
    expect(res.body.byDay).toHaveLength(1);
    expect(res.body.byDay[0]).toMatchObject({ trades: 2, units: 3, valuePaise: 620_000 });
    expect(res.body.byInstrument[0]).toMatchObject({ code: instrument.code, trades: 2, valuePaise: 620_000 });

    const future = await get('/analytics/volume?from=2999-01-01', admin);
    expect(future.body.totals).toEqual({ trades: 0, units: 0, valuePaise: 0 });
  });
});