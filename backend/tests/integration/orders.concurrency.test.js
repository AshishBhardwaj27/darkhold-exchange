import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import mongoose from 'mongoose';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { Order } from '../../src/modules/orders/order.model.js';
import { Trade } from '../../src/modules/orders/trade.model.js';
import { AssetUnit } from '../../src/modules/assets/assetUnit.model.js';
import { Wallet } from '../../src/modules/wallet/wallet.model.js';
import { resetAllMarkets } from '../../src/modules/orders/marketState.js';
import { verifyExchangeInvariants } from '../../src/modules/orders/orders.invariants.js';
import { connectTestDb, clearDb, disconnectTestDb } from '../helpers/db.js';
import { createUnitsDirect } from '../helpers/catalog.js';
import { mulberry32 } from '../helpers/engineFactory.js';
import {
  createMarket, createTrader, makeClient, unitCounts, balancesOf,
  sellLimit, buyLimit, orderBody,
} from '../helpers/market.js';

const app = createApp();
const { place, get } = makeClient(app);
const TIMEOUT = 120_000;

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

describe('races', () => {
  it('a ticket can never be sold twice: 10 simultaneous sell orders for one ticket, one wins', async () => {
    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 1 });

    const responses = await Promise.all(
      Array.from({ length: 10 }, () => place(seller, sellLimit(instrument, 200_000, 1)))
    );

    expect(responses.filter((r) => r.status === 201)).toHaveLength(1);
    const refused = responses.filter((r) => r.status === 422);
    expect(refused).toHaveLength(9);
    expect(refused.every((r) => r.body.error.code === 'INSUFFICIENT_UNITS')).toBe(true);

    expect(await Order.countDocuments()).toBe(1);
    expect(await unitCounts(instrument, seller.user)).toEqual({ owned: 0, locked: 1 });
    await expectHealthy();
  }, TIMEOUT);

  it('five buyers racing for the last ticket produce exactly one trade', async () => {
    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 1 });
    const buyers = await Promise.all(Array.from({ length: 5 }, () => createTrader({ funds: 1_000_000 })));
    await place(seller, sellLimit(instrument, 200_000, 1));

    const responses = await Promise.all(buyers.map((b) => place(b, buyLimit(instrument, 200_000, 1))));

    expect(responses.every((r) => r.status === 201)).toBe(true);
    expect(await Trade.countDocuments()).toBe(1);
    expect(responses.filter((r) => r.body.order.status === 'FILLED')).toHaveLength(1);
    expect(responses.filter((r) => r.body.order.status === 'OPEN')).toHaveLength(4);
    await expectHealthy();
  }, TIMEOUT);

  it('a buyer cannot spend the same money twice across two markets at once', async () => {
    const a = await createMarket();
    const b = await createMarket();
    const buyer = await createTrader({ funds: 300_000 }); // enough for ONE ₹2,000 ticket... not two

    const responses = await Promise.all([
      place(buyer, buyLimit(a.instrument, 200_000, 1)),
      place(buyer, buyLimit(b.instrument, 200_000, 1)),
    ]);

    expect(responses.map((r) => r.status).sort()).toEqual([201, 422]);
    expect(await balancesOf(buyer.user)).toEqual({ available: 100_000, locked: 200_000 });
    await expectHealthy();
  }, TIMEOUT);
});

describe('a storm of random concurrent orders', () => {
  it('keeps every invariant, creates no money or tickets, and never fails with a 5xx', async () => {
    const random = mulberry32(7);
    const a = await createMarket();
    const b = await createMarket({ faceValuePaise: 100_000 });
    const markets = [a.instrument, b.instrument];

    const sellers = [];
    for (let i = 0; i < 3; i += 1) {
      const trader = await createTrader({ instrument: a.instrument, units: 15 });
      await createUnitsDirect(b.instrument, trader.user, 15);
      sellers.push(trader);
    }
    const buyers = await Promise.all(Array.from({ length: 4 }, () => createTrader({ funds: 5_000_000 })));
    const traders = [...sellers, ...buyers];
    const totalMoney = 4 * 5_000_000;

    const bodies = Array.from({ length: 120 }, () => {
      const instrument = markets[Math.floor(random() * 2)];
      const face = instrument.faceValuePaise;
      const trader = traders[Math.floor(random() * traders.length)];
      const side = random() < 0.5 ? 'BUY' : 'SELL';
      const quantity = 1 + Math.floor(random() * 4);
      const price = (Math.floor((face * 0.9) / 100) + Math.floor(random() * Math.floor((face * 0.3) / 100))) * 100;
      const body = random() < 0.25 ? orderBody(instrument, side, 'MARKET', quantity) : orderBody(instrument, side, 'LIMIT', quantity, price);
      return { trader, body };
    });

    const responses = await Promise.all(bodies.map(({ trader, body }) => place(trader, body)));

    for (const res of responses) {
      expect([201, 422]).toContain(res.status);
      if (res.status === 422) expect(['INSUFFICIENT_FUNDS', 'INSUFFICIENT_UNITS']).toContain(res.body.error.code);
    }
    expect(responses.filter((r) => r.status === 201).length).toBeGreaterThan(30);
    expect(await Trade.countDocuments()).toBeGreaterThan(0);

    // Conservation: nothing created, nothing destroyed.
    const wallets = await Wallet.find().lean();
    expect(wallets.reduce((sum, w) => sum + w.availablePaise + w.lockedPaise, 0)).toBe(totalMoney);
    expect(await AssetUnit.countDocuments({ instrumentId: a.instrument._id })).toBe(45);
    expect(await AssetUnit.countDocuments({ instrumentId: b.instrument._id })).toBe(45);

    await expectHealthy();
  }, TIMEOUT);
});

describe('failure handling and recovery', () => {
  it('a failure while settling cancels the order cleanly, moves nothing, and the market heals itself', async () => {
    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 2 });
    const buyer = await createTrader({ funds: 1_000_000 });

    await place(seller, sellLimit(instrument, 200_000, 2)); // loads the market; one resting sell

    // Sabotage: a stray trade already occupies number 1, so the real trade's insert breaks a unique index.
    const stray = new mongoose.Types.ObjectId();
    await Trade.collection.insertOne({
      instrumentId: instrument._id, sequence: 1, pricePaise: 1, quantity: 1,
      buyOrderId: stray, sellOrderId: stray, buyerId: stray, sellerId: stray, takerOrderId: stray,
      takerSide: 'BUY', unitIds: [], ledgerTxnId: new mongoose.Types.ObjectId(), source: 'REAL', executedAt: new Date(),
    });

    const failed = await place(buyer, buyLimit(instrument, 200_000, 1));
    expect(failed.status).toBe(500);
    expect(failed.body.error.code).toBe('ORDER_PROCESSING_FAILED');

    const failedOrder = await Order.findOne({ userId: buyer.user._id }).lean();
    expect(failedOrder).toMatchObject({ status: 'CANCELLED', cancelReason: 'SETTLEMENT_FAILED', filledQuantity: 0 });
    expect(await balancesOf(buyer.user)).toEqual({ available: 1_000_000, locked: 0 });
    expect(await unitCounts(instrument, seller.user)).toEqual({ owned: 0, locked: 2 });
    expect(await Trade.countDocuments()).toBe(1); // only the stray

    // The next order works: the book is rebuilt from the database and trade numbering continues.
    const retry = await place(buyer, buyLimit(instrument, 200_000, 1));
    expect(retry.status).toBe(201);
    expect(retry.body.order.status).toBe('FILLED');
    expect(retry.body.trades[0].sequence).toBe(2);
    expect(await balancesOf(buyer.user)).toEqual({ available: 800_000, locked: 0 });

    await Trade.deleteOne({ buyOrderId: stray }); // remove the sabotage before the final audit
    await expectHealthy();
  }, TIMEOUT);

  it('rebuilds the order book from the database after a restart, keeping time priority', async () => {
    const { instrument } = await createMarket();
    const s1 = await createTrader({ instrument, units: 2 });
    const s2 = await createTrader({ instrument, units: 2 });
    const buyer = await createTrader({ funds: 2_000_000 });

    const first = await place(s1, sellLimit(instrument, 210_000, 2));
    const second = await place(s2, sellLimit(instrument, 210_000, 2));
    await place(buyer, buyLimit(instrument, 190_000, 1)); // a resting bid too

    resetAllMarkets(); // pretend the server restarted: all in-memory state is gone

    const book = await request(app).get(`/api/v1/markets/${instrument._id}/book`);
    expect(book.body.asks).toEqual([{ price: 210_000, quantity: 4, orderCount: 2 }]);
    expect(book.body.bids).toEqual([{ price: 190_000, quantity: 1, orderCount: 1 }]);

    const res = await place(buyer, buyLimit(instrument, 210_000, 3));
    expect(res.body.trades.map((t) => t.quantity)).toEqual([2, 1]);
    expect((await get(s1, first.body.order.id)).body.order.status).toBe('FILLED'); // first in line was served first
    expect((await get(s2, second.body.order.id)).body.order).toMatchObject({ status: 'PARTIALLY_FILLED', filledQuantity: 1 });
    await expectHealthy();
  }, TIMEOUT);
});