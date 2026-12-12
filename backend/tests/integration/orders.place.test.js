import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { Order } from '../../src/modules/orders/order.model.js';
import { Trade } from '../../src/modules/orders/trade.model.js';
import { Instrument } from '../../src/modules/assets/instrument.model.js';
import { AssetUnit } from '../../src/modules/assets/assetUnit.model.js';
import { RejectedOrder } from '../../src/modules/analytics/rejectedOrder.model.js';
import { resetAllMarkets } from '../../src/modules/orders/marketState.js';
import { verifyExchangeInvariants } from '../../src/modules/orders/orders.invariants.js';
import { connectTestDb, clearDb, disconnectTestDb } from '../helpers/db.js';
import {
  createMarket, createTrader, makeClient, unitCounts, balancesOf,
  sellLimit, buyLimit, marketBuy, marketSell,
} from '../helpers/market.js';

const app = createApp();
const { place, get } = makeClient(app);

beforeAll(connectTestDb);
beforeEach(async () => {
  await clearDb();
  resetAllMarkets();
});
afterAll(disconnectTestDb);

async function expectHealthy() {
  const report = await verifyExchangeInvariants();
  expect(report.problems).toEqual([]);
}

describe('request validation', () => {
  it('requires login and an Idempotency-Key', async () => {
    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 1 });

    const anonymous = await request(app).post('/api/v1/orders').send(sellLimit(instrument, 200_000, 1));
    expect(anonymous.status).toBe(401);

    const noKey = await request(app).post('/api/v1/orders').set(seller.headers).send(sellLimit(instrument, 200_000, 1));
    expect(noKey.status).toBe(400);
    expect(noKey.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
  });

  it.each([
    ['a LIMIT order without a price', (i) => ({ ...sellLimit(i, 200_000, 1), pricePaise: undefined })],
    ['a MARKET order with a price', (i) => ({ ...marketSell(i, 1), pricePaise: 200_000 })],
    ['an unknown side', (i) => ({ ...sellLimit(i, 200_000, 1), side: 'HOLD' })],
    ['an unknown order type', (i) => ({ ...sellLimit(i, 200_000, 1), type: 'STOP' })],
    ['zero quantity', (i) => sellLimit(i, 200_000, 0)],
    ['a quantity above the limit', (i) => sellLimit(i, 200_000, 1001)],
    ['a fractional quantity', (i) => sellLimit(i, 200_000, 1.5)],
    ['a string price', (i) => ({ ...sellLimit(i, 200_000, 1), pricePaise: '200000' })],
    ['a negative price', (i) => sellLimit(i, -5, 1)],
    ['an absurdly large price', (i) => sellLimit(i, 10 ** 12, 1)],
    ['an unknown field (userId)', (i) => ({ ...sellLimit(i, 200_000, 1), userId: 'someone-else' })],
    ['a malformed instrument id', (i) => ({ ...sellLimit(i, 200_000, 1), instrumentId: 'nope' })],
  ])('rejects %s', async (_name, build) => {
    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 1 });

    const res = await place(seller, build(instrument));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(await Order.countDocuments()).toBe(0);
  });

  it('returns 404 for an unknown instrument', async () => {
    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 1 });
    const res = await place(seller, { ...sellLimit(instrument, 200_000, 1), instrumentId: 'a'.repeat(24) });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('INSTRUMENT_NOT_FOUND');
  });
});

describe('resting orders', () => {
  it('a sell order locks the tickets and rests in the book', async () => {
    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 5 });

    const res = await place(seller, sellLimit(instrument, 220_000, 3));
    expect(res.status).toBe(201);
    expect(res.body.order).toMatchObject({ side: 'SELL', status: 'OPEN', filledQuantity: 0, remainingQuantity: 3, pricePaise: 220_000 });
    expect(res.body.trades).toEqual([]);

    expect(await unitCounts(instrument, seller.user)).toEqual({ owned: 2, locked: 3 });

    const book = await request(app).get(`/api/v1/markets/${instrument._id}/book`);
    expect(book.body.asks).toEqual([{ price: 220_000, quantity: 3, orderCount: 1 }]);
    expect(book.body.bestAsk).toBe(220_000);
    await expectHealthy();
  });

  it('a buy order reserves funds and rests in the book', async () => {
    const { instrument } = await createMarket();
    const buyer = await createTrader({ funds: 1_000_000 });

    const res = await place(buyer, buyLimit(instrument, 190_000, 2));
    expect(res.status).toBe(201);
    expect(res.body.order.status).toBe('OPEN');
    expect(await balancesOf(buyer.user)).toEqual({ available: 620_000, locked: 380_000 });

    const book = await request(app).get(`/api/v1/markets/${instrument._id}/book`);
    expect(book.body.bids).toEqual([{ price: 190_000, quantity: 2, orderCount: 1 }]);
    await expectHealthy();
  });
});

describe('matching and settlement', () => {
  it('a buyer crossing the spread pays the resting price and is refunded the difference', async () => {
    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 5 });
    const buyer = await createTrader({ funds: 1_000_000 });

    const resting = await place(seller, sellLimit(instrument, 200_000, 3));
    const res = await place(buyer, buyLimit(instrument, 210_000, 2));

    expect(res.status).toBe(201);
    expect(res.body.order).toMatchObject({ status: 'FILLED', filledQuantity: 2 });
    expect(res.body.trades).toHaveLength(1);
    expect(res.body.trades[0]).toMatchObject({ pricePaise: 200_000, quantity: 2, side: 'BUY', role: 'TAKER' });

    // buyer paid 2 x ₹2,000 (not ₹2,100) and the unused reserve came back
    expect(await balancesOf(buyer.user)).toEqual({ available: 600_000, locked: 0 });
    expect(await balancesOf(seller.user)).toEqual({ available: 400_000, locked: 0 });
    expect(await unitCounts(instrument, buyer.user)).toEqual({ owned: 2, locked: 0 });
    expect(await unitCounts(instrument, seller.user)).toEqual({ owned: 2, locked: 1 });

    const sellOrder = await get(seller, resting.body.order.id);
    expect(sellOrder.body.order).toMatchObject({ status: 'PARTIALLY_FILLED', filledQuantity: 2, remainingQuantity: 1 });
    expect(sellOrder.body.trades[0]).toMatchObject({ side: 'SELL', role: 'MAKER' });

    const trade = await Trade.findOne().lean();
    expect(trade).toMatchObject({ pricePaise: 200_000, quantity: 2, sequence: 1, source: 'REAL' });
    expect(trade.unitIds).toHaveLength(2);
    await expectHealthy();
  });

  it('a resting buyer is paid at its own price when a seller crosses', async () => {
    const { instrument } = await createMarket();
    const buyer = await createTrader({ funds: 1_000_000 });
    const seller = await createTrader({ instrument, units: 2 });

    await place(buyer, buyLimit(instrument, 210_000, 2));
    const res = await place(seller, sellLimit(instrument, 200_000, 2));

    expect(res.body.trades[0]).toMatchObject({ pricePaise: 210_000, quantity: 2, side: 'SELL', role: 'TAKER' });
    expect(await balancesOf(seller.user)).toEqual({ available: 420_000, locked: 0 });
    expect(await balancesOf(buyer.user)).toEqual({ available: 580_000, locked: 0 });
    await expectHealthy();
  });

  it('walks several price levels in price order with the right refunds', async () => {
    const { instrument } = await createMarket();
    const s1 = await createTrader({ instrument, units: 1 });
    const s2 = await createTrader({ instrument, units: 1 });
    const s3 = await createTrader({ instrument, units: 5 });
    const buyer = await createTrader({ funds: 2_000_000 });

    await place(s3, sellLimit(instrument, 210_000, 5));
    await place(s2, sellLimit(instrument, 205_000, 1));
    await place(s1, sellLimit(instrument, 200_000, 1));

    const res = await place(buyer, buyLimit(instrument, 210_000, 4));
    expect(res.body.trades.map((t) => [t.pricePaise, t.quantity])).toEqual([
      [200_000, 1],
      [205_000, 1],
      [210_000, 2],
    ]);
    expect(await balancesOf(buyer.user)).toEqual({ available: 2_000_000 - 825_000, locked: 0 });
    expect(await balancesOf(s1.user)).toEqual({ available: 200_000, locked: 0 });
    expect(await balancesOf(s3.user)).toEqual({ available: 420_000, locked: 0 });
    await expectHealthy();
  });

  it('is first-come-first-served within a price', async () => {
    const { instrument } = await createMarket();
    const s1 = await createTrader({ instrument, units: 2 });
    const s2 = await createTrader({ instrument, units: 2 });
    const buyer = await createTrader({ funds: 2_000_000 });

    const first = await place(s1, sellLimit(instrument, 220_000, 2));
    const second = await place(s2, sellLimit(instrument, 220_000, 2));
    const res = await place(buyer, buyLimit(instrument, 220_000, 3));

    expect(res.body.trades.map((t) => t.quantity)).toEqual([2, 1]);
    expect((await get(s1, first.body.order.id)).body.order.status).toBe('FILLED');
    expect((await get(s2, second.body.order.id)).body.order).toMatchObject({ status: 'PARTIALLY_FILLED', filledQuantity: 1 });
    await expectHealthy();
  });

  it('a market buy reserves up to the collar cap, pays resting prices, and cancels what it cannot fill', async () => {
    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 2 });
    const buyer = await createTrader({ funds: 2_000_000 });

    await place(seller, sellLimit(instrument, 200_000, 2));
    const res = await place(buyer, marketBuy(instrument, 5));

    expect(res.status).toBe(201);
    expect(res.body.order).toMatchObject({
      type: 'MARKET',
      status: 'CANCELLED',
      cancelReason: 'UNFILLED_MARKET_REMAINDER',
      filledQuantity: 2,
      remainingQuantity: 3,
    });
    expect(res.body.trades).toHaveLength(1);
    expect(await balancesOf(buyer.user)).toEqual({ available: 1_600_000, locked: 0 }); // only paid for 2 tickets
    expect(await unitCounts(instrument, buyer.user)).toEqual({ owned: 2, locked: 0 });
    await expectHealthy();
  });

  it('a market sell fills against resting bids and unlocks the tickets it could not sell', async () => {
    const { instrument } = await createMarket();
    const bidder = await createTrader({ funds: 1_000_000 });
    const seller = await createTrader({ instrument, units: 3 });

    await place(bidder, buyLimit(instrument, 200_000, 2));
    const res = await place(seller, marketSell(instrument, 3));

    expect(res.body.order).toMatchObject({ status: 'CANCELLED', filledQuantity: 2, cancelReason: 'UNFILLED_MARKET_REMAINDER' });
    expect(await unitCounts(instrument, seller.user)).toEqual({ owned: 1, locked: 0 });
    expect(await balancesOf(seller.user)).toEqual({ available: 400_000, locked: 0 });
    await expectHealthy();
  });

  it('a market order into an empty book is cancelled and holds nothing', async () => {
    const { instrument } = await createMarket();
    const buyer = await createTrader({ funds: 1_000_000 });

    const res = await place(buyer, marketBuy(instrument, 2));
    expect(res.body.order).toMatchObject({ status: 'CANCELLED', filledQuantity: 0 });
    expect(await balancesOf(buyer.user)).toEqual({ available: 1_000_000, locked: 0 });
    await expectHealthy();
  });

  it('never matches a user against their own order (self-trade prevention)', async () => {
    const { instrument } = await createMarket();
    const trader = await createTrader({ instrument, units: 2, funds: 1_000_000 });

    await place(trader, sellLimit(instrument, 200_000, 1));
    const res = await place(trader, buyLimit(instrument, 200_000, 1));

    expect(res.body.order).toMatchObject({ status: 'CANCELLED', cancelReason: 'SELF_TRADE_PREVENTED', filledQuantity: 0 });
    expect(res.body.trades).toEqual([]);
    expect(await balancesOf(trader.user)).toEqual({ available: 1_000_000, locked: 0 });
    expect(await unitCounts(instrument, trader.user)).toEqual({ owned: 1, locked: 1 });
    await expectHealthy();
  });
});

describe('rules enforced by the backend', () => {
  it('rejects a price above the collar with a clear message, locks nothing, and records the attempt', async () => {
    const { instrument } = await createMarket(); // face ₹2,000 x 1.2 = ₹2,400
    const seller = await createTrader({ instrument, units: 2 });

    const res = await place(seller, sellLimit(instrument, 240_100, 1));
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('PRICE_ABOVE_COLLAR');
    expect(res.body.error.message).toContain('₹2,401.00');
    expect(res.body.error.message).toContain('₹2,400.00');
    expect(res.body.error.details.maxPricePaise).toBe(240_000);

    expect(await unitCounts(instrument, seller.user)).toEqual({ owned: 2, locked: 0 });
    expect(await Order.countDocuments()).toBe(0);

    const rejected = await RejectedOrder.find().lean();
    expect(rejected).toHaveLength(1);
    expect(rejected[0]).toMatchObject({ reasonCode: 'PRICE_ABOVE_COLLAR', pricePaise: 240_100, side: 'SELL', type: 'LIMIT' });
  });

  it('accepts a price exactly at the cap, and applies the cap to buy orders too', async () => {
    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 1 });
    const buyer = await createTrader({ funds: 1_000_000 });

    expect((await place(seller, sellLimit(instrument, 240_000, 1))).status).toBe(201);

    const tooHigh = await place(buyer, buyLimit(instrument, 250_000, 1));
    expect(tooHigh.status).toBe(422);
    expect(tooHigh.body.error.code).toBe('PRICE_ABOVE_COLLAR');
    expect(await balancesOf(buyer.user)).toEqual({ available: 1_000_000, locked: 0 });
  });

  it('rejects prices that are off the tick or below the minimum', async () => {
    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 2 });

    const offTick = await place(seller, sellLimit(instrument, 150_050, 1));
    expect(offTick.body.error.code).toBe('INVALID_PRICE_TICK');
    const tooLow = await place(seller, sellLimit(instrument, 50, 1));
    expect(tooLow.body.error.code).toBe('PRICE_BELOW_MINIMUM');
  });

  it('enforces a changed collar immediately', async () => {
    const { instrument, category } = await createMarket();
    const seller = await createTrader({ instrument, units: 2 });
    expect((await place(seller, sellLimit(instrument, 300_000, 1))).status).toBe(422);

    category.maxResaleBps = 15_000; // ₹3,000 cap
    await category.save();
    expect((await place(seller, sellLimit(instrument, 300_000, 1))).status).toBe(201);
  });

  it('refuses to sell tickets you do not have, or have already listed', async () => {
    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 2 });
    const stranger = await createTrader({ instrument, units: 0 });

    const tooMany = await place(seller, sellLimit(instrument, 200_000, 3));
    expect(tooMany.status).toBe(422);
    expect(tooMany.body.error.code).toBe('INSUFFICIENT_UNITS');

    expect((await place(stranger, sellLimit(instrument, 200_000, 1))).body.error.code).toBe('INSUFFICIENT_UNITS');

    expect((await place(seller, sellLimit(instrument, 200_000, 2))).status).toBe(201);
    const again = await place(seller, sellLimit(instrument, 200_000, 1)); // both already listed
    expect(again.body.error.code).toBe('INSUFFICIENT_UNITS');
    expect(await unitCounts(instrument, seller.user)).toEqual({ owned: 0, locked: 2 });
    await expectHealthy();
  });

  it('refuses a buy the wallet cannot cover, with the amounts in the message', async () => {
    const { instrument } = await createMarket();
    const buyer = await createTrader({ funds: 100_000 });

    const res = await place(buyer, buyLimit(instrument, 200_000, 1));
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('INSUFFICIENT_FUNDS');
    expect(res.body.error.message).toContain('₹2,000.00');
    expect(res.body.error.message).toContain('₹1,000.00');
    expect(res.body.error.details).toEqual({ requiredPaise: 200_000, availablePaise: 100_000 });
    expect(await balancesOf(buyer.user)).toEqual({ available: 100_000, locked: 0 });
    expect(await RejectedOrder.countDocuments({ reasonCode: 'INSUFFICIENT_FUNDS' })).toBe(1);
  });

  it('a market buy must be able to afford the worst case (the collar cap)', async () => {
    const { instrument } = await createMarket();
    const buyer = await createTrader({ funds: 100_000 });

    const res = await place(buyer, marketBuy(instrument, 1));
    expect(res.status).toBe(422);
    expect(res.body.error.message).toContain('up to ₹2,400.00');
  });

  it('refuses orders on a halted market', async () => {
    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 1 });
    await Instrument.updateOne({ _id: instrument._id }, { status: 'HALTED' });

    const res = await place(seller, sellLimit(instrument, 200_000, 1));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('MARKET_HALTED');
    expect(await unitCounts(instrument, seller.user)).toEqual({ owned: 1, locked: 0 });
    expect(await RejectedOrder.countDocuments({ reasonCode: 'MARKET_HALTED' })).toBe(1);
  });
});

describe('idempotent order placement', () => {
  it('replaying a request returns the same order without placing a second one', async () => {
    const { instrument } = await createMarket();
    const buyer = await createTrader({ funds: 1_000_000 });
    const key = randomUUID();
    const body = buyLimit(instrument, 190_000, 2);

    const first = await place(buyer, body, key);
    const replay = await place(buyer, body, key);

    expect(first.status).toBe(201);
    expect(replay.status).toBe(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body).toEqual(first.body);
    expect(await Order.countDocuments()).toBe(1);
    expect(await balancesOf(buyer.user)).toEqual({ available: 620_000, locked: 380_000 });
  });

  it('the same key with a different order is rejected', async () => {
    const { instrument } = await createMarket();
    const buyer = await createTrader({ funds: 1_000_000 });
    const key = randomUUID();

    await place(buyer, buyLimit(instrument, 190_000, 2), key);
    const res = await place(buyer, buyLimit(instrument, 190_000, 3), key);

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
    expect(await Order.countDocuments()).toBe(1);
  });

  it('ten simultaneous identical requests create exactly one order', async () => {
    const { instrument } = await createMarket();
    const buyer = await createTrader({ funds: 1_000_000 });
    const key = randomUUID();
    const body = buyLimit(instrument, 190_000, 2);

    const responses = await Promise.all(Array.from({ length: 10 }, () => place(buyer, body, key)));

    expect(responses.every((r) => r.status === 201)).toBe(true);
    expect(new Set(responses.map((r) => r.body.order.id)).size).toBe(1);
    expect(await Order.countDocuments()).toBe(1);
    expect(await balancesOf(buyer.user)).toEqual({ available: 620_000, locked: 380_000 });
    await expectHealthy();
  });
});

describe('reading orders and books', () => {
  it('GET /orders/:id shows my own order only', async () => {
    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 1 });
    const other = await createTrader({ funds: 1_000 });

    const placed = await place(seller, sellLimit(instrument, 200_000, 1));
    const id = placed.body.order.id;

    expect((await get(seller, id)).status).toBe(200);
    const foreign = await get(other, id);
    expect(foreign.status).toBe(404);
    expect(foreign.body.error.code).toBe('ORDER_NOT_FOUND');
    expect((await request(app).get(`/api/v1/orders/${id}`)).status).toBe(401);
    expect((await get(seller, 'not-an-id')).status).toBe(400);
  });

  it('GET /markets/:id/book is public, aggregates levels and validates input', async () => {
    const { instrument } = await createMarket();
    const s1 = await createTrader({ instrument, units: 2 });
    const s2 = await createTrader({ instrument, units: 3 });
    await place(s1, sellLimit(instrument, 220_000, 2));
    await place(s2, sellLimit(instrument, 220_000, 3));
    await place(s2, sellLimit(instrument, 230_000, 0 + 0 === 0 ? 0 : 0)).catch(() => {});

    const book = await request(app).get(`/api/v1/markets/${instrument._id}/book?depth=5`);
    expect(book.status).toBe(200);
    expect(book.body.asks).toEqual([{ price: 220_000, quantity: 5, orderCount: 2 }]);
    expect(book.body.spread).toBeNull();

    expect((await request(app).get(`/api/v1/markets/${'a'.repeat(24)}/book`)).status).toBe(404);
    expect((await request(app).get(`/api/v1/markets/${instrument._id}/book?depth=0`)).status).toBe(400);
  });
});