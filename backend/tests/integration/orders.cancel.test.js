import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { Instrument } from '../../src/modules/assets/instrument.model.js';
import { resetAllMarkets } from '../../src/modules/orders/marketState.js';
import { verifyExchangeInvariants } from '../../src/modules/orders/orders.invariants.js';
import { connectTestDb, clearDb, disconnectTestDb } from '../helpers/db.js';
import {
  createMarket, createTrader, makeClient, unitCounts, balancesOf, sellLimit, buyLimit,
} from '../helpers/market.js';

const app = createApp();
const { place, cancel } = makeClient(app);
const bookOf = (instrument) => request(app).get(`/api/v1/markets/${instrument._id}/book`);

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

describe('cancelling orders', () => {
  it('cancelling a resting buy gives the reserved money back', async () => {
    const { instrument } = await createMarket();
    const buyer = await createTrader({ funds: 1_000_000 });
    const placed = await place(buyer, buyLimit(instrument, 190_000, 2));
    expect(await balancesOf(buyer.user)).toEqual({ available: 620_000, locked: 380_000 });

    const res = await cancel(buyer, placed.body.order.id);
    expect(res.status).toBe(200);
    expect(res.body.order).toMatchObject({ status: 'CANCELLED', cancelReason: 'USER_REQUESTED', filledQuantity: 0 });

    expect(await balancesOf(buyer.user)).toEqual({ available: 1_000_000, locked: 0 });
    expect((await bookOf(instrument)).body.bids).toEqual([]);
    await expectHealthy();
  });

  it('cancelling a resting sell unlocks the tickets', async () => {
    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 3 });
    const placed = await place(seller, sellLimit(instrument, 220_000, 2));
    expect(await unitCounts(instrument, seller.user)).toEqual({ owned: 1, locked: 2 });

    const res = await cancel(seller, placed.body.order.id);
    expect(res.status).toBe(200);
    expect(await unitCounts(instrument, seller.user)).toEqual({ owned: 3, locked: 0 });
    expect((await bookOf(instrument)).body.asks).toEqual([]);
    await expectHealthy();
  });

  it('cancelling a partly filled buy gives back only the unfilled part', async () => {
    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 1 });
    const buyer = await createTrader({ funds: 1_000_000 });
    await place(seller, sellLimit(instrument, 200_000, 1));

    const placed = await place(buyer, buyLimit(instrument, 200_000, 3)); // 1 fills, 2 rest
    expect(placed.body.order).toMatchObject({ status: 'PARTIALLY_FILLED', filledQuantity: 1 });
    expect(await balancesOf(buyer.user)).toEqual({ available: 400_000, locked: 400_000 });

    const res = await cancel(buyer, placed.body.order.id);
    expect(res.body.order).toMatchObject({ status: 'CANCELLED', filledQuantity: 1, remainingQuantity: 2 });
    expect(await balancesOf(buyer.user)).toEqual({ available: 800_000, locked: 0 }); // paid for exactly one ticket
    expect(await unitCounts(instrument, buyer.user)).toEqual({ owned: 1, locked: 0 });
    await expectHealthy();
  });

  it('cancelling a partly filled sell unlocks only the unsold tickets', async () => {
    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 3 });
    const buyer = await createTrader({ funds: 1_000_000 });
    const placed = await place(seller, sellLimit(instrument, 200_000, 3));
    await place(buyer, buyLimit(instrument, 200_000, 1));

    const res = await cancel(seller, placed.body.order.id);
    expect(res.body.order).toMatchObject({ status: 'CANCELLED', filledQuantity: 1 });
    expect(await unitCounts(instrument, seller.user)).toEqual({ owned: 2, locked: 0 });
    expect(await balancesOf(seller.user)).toEqual({ available: 200_000, locked: 0 });
    await expectHealthy();
  });

  it('cancelling twice is harmless and refunds only once', async () => {
    const { instrument } = await createMarket();
    const buyer = await createTrader({ funds: 1_000_000 });
    const placed = await place(buyer, buyLimit(instrument, 190_000, 2));

    const first = await cancel(buyer, placed.body.order.id);
    const second = await cancel(buyer, placed.body.order.id);

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(second.body.order.status).toBe('CANCELLED');
    expect(await balancesOf(buyer.user)).toEqual({ available: 1_000_000, locked: 0 });
    await expectHealthy();
  });

  it('twenty simultaneous cancels of one order refund exactly once', async () => {
    const { instrument } = await createMarket();
    const buyer = await createTrader({ funds: 1_000_000 });
    const placed = await place(buyer, buyLimit(instrument, 190_000, 2));

    const responses = await Promise.all(Array.from({ length: 20 }, () => cancel(buyer, placed.body.order.id)));

    expect(responses.every((r) => r.status === 200)).toBe(true);
    expect(await balancesOf(buyer.user)).toEqual({ available: 1_000_000, locked: 0 });
    await expectHealthy();
  });

  it('a filled order cannot be cancelled', async () => {
    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 1 });
    const buyer = await createTrader({ funds: 1_000_000 });
    const resting = await place(seller, sellLimit(instrument, 200_000, 1));
    await place(buyer, buyLimit(instrument, 200_000, 1));

    const res = await cancel(seller, resting.body.order.id);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ORDER_NOT_CANCELLABLE');
    expect(res.body.error.message).toContain('filled');
  });

  it("cannot cancel someone else's order, unknown or malformed ids, or without logging in", async () => {
    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 1 });
    const other = await createTrader({ funds: 1_000 });
    const placed = await place(seller, sellLimit(instrument, 200_000, 1));
    const id = placed.body.order.id;

    expect((await cancel(other, id)).status).toBe(404);
    expect((await cancel(seller, 'a'.repeat(24))).status).toBe(404);
    expect((await cancel(seller, 'not-an-id')).status).toBe(400);
    expect((await request(app).delete(`/api/v1/orders/${id}`)).status).toBe(401);
    expect(await unitCounts(instrument, seller.user)).toEqual({ owned: 0, locked: 1 }); // untouched
  });

  it('still works while the market is halted', async () => {
    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 1 });
    const placed = await place(seller, sellLimit(instrument, 200_000, 1));
    await Instrument.updateOne({ _id: instrument._id }, { status: 'HALTED' });

    const res = await cancel(seller, placed.body.order.id);
    expect(res.status).toBe(200);
    expect(await unitCounts(instrument, seller.user)).toEqual({ owned: 1, locked: 0 });
  });

  it('a cancelled order can no longer be matched', async () => {
    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 1 });
    const buyer = await createTrader({ funds: 1_000_000 });
    const placed = await place(seller, sellLimit(instrument, 200_000, 1));
    await cancel(seller, placed.body.order.id);

    const res = await place(buyer, buyLimit(instrument, 200_000, 1));
    expect(res.body.trades).toEqual([]);
    expect(res.body.order.status).toBe('OPEN');
    await expectHealthy();
  });

  it('a cancel racing a buy leaves exactly one winner and a consistent exchange', async () => {
    for (let round = 0; round < 5; round += 1) {
      const { instrument } = await createMarket();
      const seller = await createTrader({ instrument, units: 1 });
      const buyer = await createTrader({ funds: 1_000_000 });
      const resting = await place(seller, sellLimit(instrument, 200_000, 1));

      const [cancelled, bought] = await Promise.all([
        cancel(seller, resting.body.order.id),
        place(buyer, buyLimit(instrument, 200_000, 1)),
      ]);

      if (cancelled.status === 200) {
        // the cancel got there first: nothing left to buy
        expect(cancelled.body.order.status).toBe('CANCELLED');
        expect(bought.body.order.status).toBe('OPEN');
        expect(await unitCounts(instrument, seller.user)).toEqual({ owned: 1, locked: 0 });
      } else {
        // the buy got there first: it is a normal, completed sale
        expect(cancelled.status).toBe(409);
        expect(bought.body.order.status).toBe('FILLED');
        expect(await balancesOf(seller.user)).toEqual({ available: 200_000, locked: 0 });
      }
      await expectHealthy();
    }
  }, 60_000);
});