import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import mongoose from 'mongoose';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { Order } from '../../src/modules/orders/order.model.js';
import { Instrument } from '../../src/modules/assets/instrument.model.js';
import { AssetUnit } from '../../src/modules/assets/assetUnit.model.js';
import { UNIT_STATUS } from '../../src/modules/assets/assets.constants.js';
import { AuditLog } from '../../src/modules/audit/audit.model.js';
import { ROLE } from '../../src/modules/users/user.constants.js';
import { resetAllMarkets } from '../../src/modules/orders/marketState.js';
import { recoverMarkets } from '../../src/modules/orders/recovery.js';
import { lockUnits } from '../../src/modules/orders/orderHoldings.js';
import { verifyExchangeInvariants } from '../../src/modules/orders/orders.invariants.js';
import { reserveFunds } from '../../src/modules/wallet/wallet.service.js';
import { runInTransaction } from '../../src/utils/transaction.js';
import { connectTestDb, clearDb, disconnectTestDb } from '../helpers/db.js';
import { createUserDirect, tokenFor, bearer } from '../helpers/auth.js';
import {
  createMarket, createTrader, makeClient, unitCounts, balancesOf, sellLimit, buyLimit,
} from '../helpers/market.js';

const app = createApp();
const { place, cancel } = makeClient(app);
const bookOf = (instrument) => request(app).get(`/api/v1/markets/${instrument._id}/book`);
const adminHeaders = async () => bearer(tokenFor(await createUserDirect({ role: ROLE.ADMIN })));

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

// Recreates what the database looks like if the server dies between the two transactions:
// the money or tickets are held and the order exists as ACCEPTED, but it was never matched.
async function createInterruptedOrder({ trader, instrument, side, price, quantity, sequence }) {
  const orderId = new mongoose.Types.ObjectId();
  await runInTransaction(async (session) => {
    if (side === 'BUY') {
      await reserveFunds({ userId: String(trader.user._id), amountPaise: price * quantity, ref: `order:${orderId}` }, session);
    } else {
      await lockUnits({ userId: trader.user._id, instrumentId: instrument._id, quantity, orderId }, session);
    }
    await Order.create(
      [{
        _id: orderId, userId: trader.user._id, instrumentId: instrument._id, side, type: 'LIMIT',
        pricePaise: price, quantity, status: 'ACCEPTED', sequence, reservePricePaise: side === 'BUY' ? price : null,
      }],
      { session }
    );
  });
  return orderId;
}

// Simulates database damage: tickets that should be locked by a resting sell order are freed.
const unlockTicketsOf = (orderId) =>
  AssetUnit.updateMany({ lockedByOrderId: orderId }, { $set: { status: UNIT_STATUS.OWNED, lockedByOrderId: null } });

describe('startup recovery', () => {
  it('does nothing on an empty database', async () => {
    expect(await recoverMarkets()).toEqual({ markets: 0, abortedOrders: 0, halted: [] });
  });

  it('rebuilds the books and cancels and refunds orders that were interrupted mid-flight', async () => {
    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 3 });
    const buyer = await createTrader({ funds: 1_000_000 });
    const otherBuyer = await createTrader({ funds: 1_000_000 });

    await place(seller, sellLimit(instrument, 210_000, 2));
    await place(buyer, buyLimit(instrument, 190_000, 1));
    const stuckBuy = await createInterruptedOrder({ trader: otherBuyer, instrument, side: 'BUY', price: 200_000, quantity: 2, sequence: 100 });
    const stuckSell = await createInterruptedOrder({ trader: seller, instrument, side: 'SELL', price: 205_000, quantity: 1, sequence: 101 });
    expect(await balancesOf(otherBuyer.user)).toEqual({ available: 600_000, locked: 400_000 });
    expect(await unitCounts(instrument, seller.user)).toEqual({ owned: 0, locked: 3 });

    resetAllMarkets(); // the server "restarts"
    const summary = await recoverMarkets();

    expect(summary).toEqual({ markets: 1, abortedOrders: 2, halted: [] });
    for (const id of [stuckBuy, stuckSell]) {
      expect(await Order.findById(id).lean()).toMatchObject({ status: 'CANCELLED', cancelReason: 'ABANDONED_ON_RESTART' });
    }
    expect(await balancesOf(otherBuyer.user)).toEqual({ available: 1_000_000, locked: 0 });
    expect(await unitCounts(instrument, seller.user)).toEqual({ owned: 1, locked: 2 });

    const book = await bookOf(instrument);
    expect(book.body.asks).toEqual([{ price: 210_000, quantity: 2, orderCount: 1 }]);
    expect(book.body.bids).toEqual([{ price: 190_000, quantity: 1, orderCount: 1 }]);

    // and trading carries on normally
    const trade = await place(otherBuyer, buyLimit(instrument, 210_000, 1));
    expect(trade.body.order.status).toBe('FILLED');
    await expectHealthy();
  });

  it('halts a market whose data is inconsistent, and will not resume it until it is repaired', async () => {
    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 2 });
    const buyer = await createTrader({ funds: 1_000_000 });
    const admin = await adminHeaders();
    const resting = await place(seller, sellLimit(instrument, 200_000, 2));
    const orderId = resting.body.order.id;

    await unlockTicketsOf(orderId); // damage the database
    resetAllMarkets();
    const summary = await recoverMarkets();

    expect(summary.halted).toEqual([String(instrument._id)]);
    expect((await Instrument.findById(instrument._id)).status).toBe('HALTED');
    expect(await AuditLog.countDocuments({ action: 'MARKET_AUTO_HALTED' })).toBe(1);

    const refused = await place(buyer, buyLimit(instrument, 200_000, 1));
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('MARKET_HALTED');

    const noResume = await request(app).post(`/api/v1/admin/markets/${instrument._id}/resume`).set(admin);
    expect(noResume.status).toBe(409);
    expect(noResume.body.error.code).toBe('MARKET_INCONSISTENT');
    expect(noResume.body.error.details.problems.join(' ')).toContain('holds 0 tickets');

    // repair the data, rebuild, resume
    await AssetUnit.updateMany(
      { ownerId: seller.user._id, instrumentId: instrument._id },
      { $set: { status: UNIT_STATUS.LOCKED_ORDER, lockedByOrderId: orderId } }
    );
    const rebuilt = await request(app).post(`/api/v1/admin/markets/${instrument._id}/rebuild`).set(admin);
    expect(rebuilt.status).toBe(200);
    expect(rebuilt.body.ok).toBe(true);

    const resumed = await request(app).post(`/api/v1/admin/markets/${instrument._id}/resume`).set(admin);
    expect(resumed.status).toBe(200);
    expect((await place(buyer, buyLimit(instrument, 200_000, 1))).body.order.status).toBe('FILLED');
    await expectHealthy();
  });
});

describe('repeated failures', () => {
  it('halts a market automatically after 3 settlement failures within a minute', async () => {
    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 3 });
    const buyers = await Promise.all([1, 2, 3, 4].map(() => createTrader({ funds: 1_000_000 })));
    const resting = await place(seller, sellLimit(instrument, 200_000, 3));
    await unlockTicketsOf(resting.body.order.id); // every attempt to settle against this order will break

    for (const buyer of buyers.slice(0, 3)) {
      const res = await place(buyer, buyLimit(instrument, 200_000, 1));
      expect(res.status).toBe(500);
      expect(res.body.error.code).toBe('ORDER_PROCESSING_FAILED');
      expect(await balancesOf(buyer.user)).toEqual({ available: 1_000_000, locked: 0 }); // always refunded
    }

    expect((await Instrument.findById(instrument._id)).status).toBe('HALTED');
    expect(await AuditLog.countDocuments({ action: 'MARKET_AUTO_HALTED' })).toBe(1);

    const fourth = await place(buyers[3], buyLimit(instrument, 200_000, 1));
    expect(fourth.status).toBe(409);
    expect(fourth.body.error.code).toBe('MARKET_HALTED');
  }, 60_000);

  it('a failed cancel changes nothing, and the order book is restored from the database', async () => {
    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 2 });
    const resting = await place(seller, sellLimit(instrument, 200_000, 2));
    await unlockTicketsOf(resting.body.order.id); // releasing the tickets will now fail

    const res = await cancel(seller, resting.body.order.id);
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('CANCEL_FAILED');

    expect(await Order.findById(resting.body.order.id).lean()).toMatchObject({ status: 'OPEN', filledQuantity: 0 });
    const book = await bookOf(instrument); // the book was rebuilt, so the order is still there
    expect(book.body.asks).toEqual([{ price: 200_000, quantity: 2, orderCount: 1 }]);
  });
});

describe('admin market tools', () => {
  it('reports invariants and rebuilds a book; non-admins and unknown markets are refused', async () => {
    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 2 });
    const user = await createTrader({ funds: 1_000 });
    const admin = await adminHeaders();
    await place(seller, sellLimit(instrument, 200_000, 2));

    const report = await request(app).get(`/api/v1/admin/markets/${instrument._id}/invariants`).set(admin);
    expect(report.status).toBe(200);
    expect(report.body).toMatchObject({ ok: true, problems: [], stats: { orders: 1, activeOrders: 1, trades: 0 } });

    resetAllMarkets();
    const rebuilt = await request(app).post(`/api/v1/admin/markets/${instrument._id}/rebuild`).set(admin);
    expect(rebuilt.status).toBe(200);
    expect(rebuilt.body.ok).toBe(true);
    expect((await bookOf(instrument)).body.asks).toEqual([{ price: 200_000, quantity: 2, orderCount: 1 }]);

    expect((await request(app).get(`/api/v1/admin/markets/${instrument._id}/invariants`).set(user.headers)).status).toBe(403);
    expect((await request(app).get(`/api/v1/admin/markets/${'a'.repeat(24)}/invariants`).set(admin)).status).toBe(404);
    expect((await request(app).post(`/api/v1/admin/markets/${'a'.repeat(24)}/rebuild`).set(admin)).status).toBe(404);
  });
});