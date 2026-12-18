import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { Auction } from '../../src/modules/auctions/auction.model.js';
import { sweepExpiredAuctions } from '../../src/modules/auctions/auctions.sweeper.js';
import { AssetUnit } from '../../src/modules/assets/assetUnit.model.js';
import { Instrument } from '../../src/modules/assets/instrument.model.js';
import { Category } from '../../src/modules/assets/category.model.js';
import { LedgerTransaction } from '../../src/modules/ledger/ledger.model.js';
import { verifyLedgerIntegrity } from '../../src/modules/ledger/ledger.integrity.js';
import { connectTestDb, clearDb, disconnectTestDb } from '../helpers/db.js';
import { createMarket, createTrader, balancesOf } from '../helpers/market.js';

const app = createApp();

beforeAll(connectTestDb);
beforeEach(clearDb);
afterAll(disconnectTestDb);

// Market: face value 2,000 rupees, cap 2,400 rupees, price step 1 rupee.
// Default terms: 2,200 down to 1,800 in steps of 100, one step every 5 seconds (4 steps, ends after 25 seconds).
const terms = (instrument, overrides = {}) => ({
  instrumentId: String(instrument._id),
  quantity: 2,
  startPricePaise: 220_000,
  minPricePaise: 180_000,
  decrementPaise: 10_000,
  intervalSeconds: 5,
  ...overrides,
});
const STEADY = { intervalSeconds: 3600 }; // the price will not move during a test

const create = (trader, body, key = randomUUID()) =>
  request(app).post('/api/v1/auctions').set(trader.headers).set('Idempotency-Key', key).send(body);
const accept = (trader, id, key = randomUUID()) =>
  request(app).post(`/api/v1/auctions/${id}/accept`).set(trader.headers).set('Idempotency-Key', key);
const cancel = (trader, id) => request(app).delete(`/api/v1/auctions/${id}`).set(trader.headers);

async function unitStates(instrument, user) {
  const units = await AssetUnit.find({ instrumentId: instrument._id, ownerId: user._id }).lean();
  const counts = {};
  for (const unit of units) counts[unit.status] = (counts[unit.status] ?? 0) + 1;
  return counts;
}

/** Pretends `seconds` have already passed since the auction started. */
async function age(auctionId, seconds) {
  const auction = await Auction.findById(auctionId).lean();
  await Auction.updateOne(
    { _id: auctionId },
    { $set: { startsAt: new Date(auction.startsAt.getTime() - seconds * 1000), endsAt: new Date(auction.endsAt.getTime() - seconds * 1000) } }
  );
}

async function startAuction(overrides = {}, { units = 3 } = {}) {
  const { instrument, category } = await createMarket();
  const seller = await createTrader({ instrument, units });
  const res = await create(seller, terms(instrument, overrides));
  expect(res.status).toBe(201);
  return { instrument, category, seller, id: res.body.auction.id, auction: res.body.auction };
}
// async function startAuction(overrides = {}, { units = 3 } = {}) {
//     const { instrument, category } = await createMarket();
//     const seller = await createTrader({ instrument, units });
//     const res = await create(seller, terms(instrument, overrides));
  
//     console.log(
//         'AUCTION CREATE ERROR:',
//         res.status,
//         JSON.stringify(res.body, null, 2)
//       );
  
//     expect(res.status).toBe(201);
//     return {
//       instrument,
//       category,
//       seller,
//       id: res.body.auction.id,
//       auction: res.body.auction,
//     };
//   }

describe('creating an auction', () => {
  it('requires login and an Idempotency-Key', async () => {
    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 2 });

    const anonymous = await request(app).post('/api/v1/auctions').send(terms(instrument));
    expect(anonymous.status).toBe(401);

    const noKey = await request(app).post('/api/v1/auctions').set(seller.headers).send(terms(instrument));
    expect(noKey.status).toBe(400);
    expect(noKey.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
  });

  it('rejects unknown fields', async () => {
    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 2 });
    const res = await create(seller, { ...terms(instrument), sellerId: 'someone-else' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('locks the tickets and starts at the start price, without exposing user ids', async () => {
    const { instrument, seller, auction } = await startAuction();
    expect(auction).toMatchObject({ status: 'ACTIVE', quantity: 2, currentPricePaise: 220_000, startPricePaise: 220_000 });
    expect(auction.instrument.code).toBe(instrument.code);
    expect(auction).not.toHaveProperty('sellerId');
    expect(await unitStates(instrument, seller.user)).toEqual({ OWNED: 1, LOCKED_AUCTION: 2 });
  });

  it.each([
    ['a start price above the market cap', { startPricePaise: 250_000 }, 'PRICE_ABOVE_COLLAR'],
    ['a price that is not on the price step', { startPricePaise: 220_050 }, 'INVALID_PRICE_TICK'],
    ['a start price that is not above the minimum', { startPricePaise: 180_000 }, 'AUCTION_PRICE_RANGE'],
    ['an interval that is too short', { intervalSeconds: 2 }, 'AUCTION_INTERVAL_OUT_OF_RANGE'],
  ])('rejects %s', async (_name, overrides, code) => {
    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 3 });
    const res = await create(seller, terms(instrument, overrides));
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe(code);
    expect(await Auction.countDocuments()).toBe(0);
    expect(await unitStates(instrument, seller.user)).toEqual({ OWNED: 3 });
  });

  it('rejects a lot larger than the tickets you own, and changes nothing', async () => {
    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 3 });
    const res = await create(seller, terms(instrument, { quantity: 5 }));
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('INSUFFICIENT_UNITS');
    expect(await Auction.countDocuments()).toBe(0);
    expect(await unitStates(instrument, seller.user)).toEqual({ OWNED: 3 });
  });

  it('is refused while the market is halted', async () => {
    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 2 });
    await Instrument.updateOne({ _id: instrument._id }, { $set: { status: 'HALTED' } });
    const res = await create(seller, terms(instrument));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('MARKET_HALTED');
  });

  it('creates one auction when the same request is sent twice', async () => {
    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 3 });
    const key = randomUUID();
    const first = await create(seller, terms(instrument), key);
    const second = await create(seller, terms(instrument), key);
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(second.body.auction.id).toBe(first.body.auction.id);
    expect(await Auction.countDocuments()).toBe(1);
    expect(await unitStates(instrument, seller.user)).toEqual({ OWNED: 1, LOCKED_AUCTION: 2 });
  });
});

describe('accepting an auction', () => {
  it('sells the whole lot at the current price: money, tickets and ledger all move together', async () => {
    const { instrument, seller, id } = await startAuction();
    const buyer = await createTrader({ funds: 1_000_000 });
    await age(id, 12); // two price drops: 2,200 -> 2,000 rupees

    const res = await accept(buyer, id);
    expect(res.status).toBe(201);
    expect(res.body.purchase).toEqual({ pricePaise: 200_000, quantity: 2, totalPaise: 400_000 });
    expect(res.body.auction).toMatchObject({ status: 'SOLD', soldPricePaise: 200_000, currentPricePaise: null });

    expect(await balancesOf(buyer.user)).toEqual({ available: 600_000, locked: 0 });
    expect(await balancesOf(seller.user)).toEqual({ available: 400_000, locked: 0 });
    expect(await unitStates(instrument, buyer.user)).toEqual({ OWNED: 2 });
    expect(await unitStates(instrument, seller.user)).toEqual({ OWNED: 1 });

    const saved = await Auction.findById(id).lean();
    expect(String(saved.buyerId)).toBe(String(buyer.user._id));
    expect(saved.unitIds).toHaveLength(2);
    expect(await LedgerTransaction.countDocuments({ type: 'AUCTION_SALE', uniqueRef: `auction:${id}` })).toBe(1);
    expect((await verifyLedgerIntegrity()).problems).toEqual([]);
  });

  it('charges the start price when accepted straight away', async () => {
    const { id } = await startAuction(STEADY);
    const buyer = await createTrader({ funds: 1_000_000 });
    const res = await accept(buyer, id);
    expect(res.body.purchase.pricePaise).toBe(220_000);
  });

  it('refuses the seller buying their own auction', async () => {
    const { seller, id } = await startAuction(STEADY);
    const res = await accept(seller, id);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('SELF_PURCHASE');
  });

  it('refuses a buyer without enough money, and changes nothing', async () => {
    const { instrument, seller, id } = await startAuction(STEADY);
    const buyer = await createTrader({ funds: 100_000 });
    const res = await accept(buyer, id);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('INSUFFICIENT_FUNDS');

    expect((await Auction.findById(id).lean()).status).toBe('ACTIVE');
    expect(await balancesOf(buyer.user)).toEqual({ available: 100_000, locked: 0 });
    expect(await unitStates(instrument, seller.user)).toEqual({ OWNED: 1, LOCKED_AUCTION: 2 });
  });

  it('tells a second buyer it is already sold', async () => {
    const { id } = await startAuction(STEADY);
    const first = await createTrader({ funds: 1_000_000 });
    const second = await createTrader({ funds: 1_000_000 });
    expect((await accept(first, id)).status).toBe(201);

    const late = await accept(second, id);
    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe('AUCTION_ALREADY_SOLD');
    expect(await balancesOf(second.user)).toEqual({ available: 1_000_000, locked: 0 });
  });

  it('charges once when the same request is sent twice', async () => {
    const { id } = await startAuction(STEADY);
    const buyer = await createTrader({ funds: 1_000_000 });
    const key = randomUUID();
    const first = await accept(buyer, id, key);
    const second = await accept(buyer, id, key);
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(await balancesOf(buyer.user)).toEqual({ available: 560_000, locked: 0 });
  });

  it('is refused while the market is halted', async () => {
    const { instrument, id } = await startAuction(STEADY);
    const buyer = await createTrader({ funds: 1_000_000 });
    await Instrument.updateOne({ _id: instrument._id }, { $set: { status: 'HALTED' } });
    const res = await accept(buyer, id);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('MARKET_HALTED');
    expect((await Auction.findById(id).lean()).status).toBe('ACTIVE');
  });

  it('never charges more than the market cap, even if an admin lowered it mid-auction', async () => {
    const { category, id } = await startAuction(STEADY);
    const buyer = await createTrader({ funds: 1_000_000 });
    await Category.updateOne({ _id: category._id }, { $set: { maxResaleBps: 10_000 } }); // cap is now the face value, 2,000 rupees
    const res = await accept(buyer, id);
    expect(res.body.purchase.pricePaise).toBe(200_000);
  });

  it('refuses an auction that has ended, closes it and returns the tickets', async () => {
    const { instrument, seller, id } = await startAuction();
    const buyer = await createTrader({ funds: 1_000_000 });
    await age(id, 30); // it ends after 25 seconds

    const res = await accept(buyer, id);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('AUCTION_EXPIRED');
    expect((await Auction.findById(id).lean()).status).toBe('EXPIRED');
    expect(await unitStates(instrument, seller.user)).toEqual({ OWNED: 3 });
    expect(await balancesOf(buyer.user)).toEqual({ available: 1_000_000, locked: 0 });
  });

  it('returns 404 for an unknown auction', async () => {
    const buyer = await createTrader({ funds: 1_000_000 });
    const res = await accept(buyer, 'a'.repeat(24));
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('AUCTION_NOT_FOUND');
  });
});

describe('simultaneous requests', () => {
  it('lets exactly one of many buyers win, and moves the money exactly once', async () => {
    const { seller, id } = await startAuction(STEADY);
    const buyers = await Promise.all(Array.from({ length: 8 }, () => createTrader({ funds: 1_000_000 })));

    const results = await Promise.all(buyers.map((buyer) => accept(buyer, id)));
    const winners = results.filter((r) => r.status === 201);
    expect(winners).toHaveLength(1);
    for (const loss of results.filter((r) => r.status !== 201)) {
      expect(loss.status).toBe(409);
      expect(loss.body.error.code).toBe('AUCTION_ALREADY_SOLD');
    }

    const winnerIndex = results.findIndex((r) => r.status === 201);
    for (const [index, buyer] of buyers.entries()) {
      const expected = index === winnerIndex ? 1_000_000 - 440_000 : 1_000_000;
      expect((await balancesOf(buyer.user)).available).toBe(expected);
    }
    expect((await balancesOf(seller.user)).available).toBe(440_000);
    expect(await LedgerTransaction.countDocuments({ type: 'AUCTION_SALE' })).toBe(1);
    expect((await verifyLedgerIntegrity()).problems).toEqual([]);
  });

  it('ends consistently when the seller cancels while a buyer accepts', async () => {
    const { instrument, seller, id } = await startAuction(STEADY);
    const buyer = await createTrader({ funds: 1_000_000 });

    const [bought, cancelled] = await Promise.all([accept(buyer, id), cancel(seller, id)]);
    const saved = await Auction.findById(id).lean();

    if (saved.status === 'SOLD') {
      expect(bought.status).toBe(201);
      expect(cancelled.status).toBe(409);
      expect(await unitStates(instrument, buyer.user)).toEqual({ OWNED: 2 });
      expect((await balancesOf(seller.user)).available).toBe(440_000);
    } else {
      expect(saved.status).toBe('CANCELLED');
      expect(cancelled.status).toBe(200);
      expect(bought.status).toBe(409);
      expect(bought.body.error.code).toBe('AUCTION_CANCELLED');
      expect(await unitStates(instrument, seller.user)).toEqual({ OWNED: 3 });
      expect(await balancesOf(buyer.user)).toEqual({ available: 1_000_000, locked: 0 });
    }
    expect((await verifyLedgerIntegrity()).problems).toEqual([]);
  });
});

describe('cancelling', () => {
  it('returns the tickets, and cancelling again is harmless', async () => {
    const { instrument, seller, id } = await startAuction(STEADY);
    const first = await cancel(seller, id);
    expect(first.status).toBe(200);
    expect(first.body.auction.status).toBe('CANCELLED');
    expect(await unitStates(instrument, seller.user)).toEqual({ OWNED: 3 });

    const again = await cancel(seller, id);
    expect(again.status).toBe(200);
    expect(again.body.auction.status).toBe('CANCELLED');
  });

  it("treats someone else's auction as missing", async () => {
    const { id } = await startAuction(STEADY);
    const stranger = await createTrader({ funds: 0 });
    const res = await cancel(stranger, id);
    expect(res.status).toBe(404);
    expect((await Auction.findById(id).lean()).status).toBe('ACTIVE');
  });

  it('cannot cancel an auction that already sold', async () => {
    const { seller, id } = await startAuction(STEADY);
    const buyer = await createTrader({ funds: 1_000_000 });
    await accept(buyer, id);
    const res = await cancel(seller, id);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('AUCTION_NOT_CANCELLABLE');
  });
});

describe('expiry', () => {
  it('closes overdue auctions, returns their tickets, and leaves the others alone', async () => {
    const { instrument, seller, id } = await startAuction({}, { units: 4 });
    const second = await create(seller, terms(instrument));
    expect(second.status).toBe(201);
    await age(id, 30);

    const result = await sweepExpiredAuctions();
    expect(result.expired).toBe(1);
    expect((await Auction.findById(id).lean()).status).toBe('EXPIRED');
    expect((await Auction.findById(second.body.auction.id).lean()).status).toBe('ACTIVE');
    expect(await unitStates(instrument, seller.user)).toEqual({ OWNED: 2, LOCKED_AUCTION: 2 });

    expect((await sweepExpiredAuctions()).expired).toBe(0);
  });

  it('closes an auction exactly once when two sweeps run at the same time', async () => {
    const { instrument, seller, id } = await startAuction();
    await age(id, 30);
    const [a, b] = await Promise.all([sweepExpiredAuctions(), sweepExpiredAuctions()]);
    expect(a.expired + b.expired).toBe(1);
    expect(await unitStates(instrument, seller.user)).toEqual({ OWNED: 3 });
  });
});

describe('reading auctions', () => {
  it('lists active auctions publicly with the live price, and paginates', async () => {
    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 4 });
    await create(seller, terms(instrument));
    await create(seller, terms(instrument));

    const list = await request(app).get('/api/v1/auctions');
    expect(list.status).toBe(200);
    expect(list.body.items).toHaveLength(2);
    expect(list.body.items[0]).toMatchObject({ status: 'ACTIVE', currentPricePaise: 220_000 });
    expect(list.body.items[0]).not.toHaveProperty('sellerId');
    expect(typeof list.body.serverTime).toBe('string');

    const sold = await request(app).get('/api/v1/auctions?status=SOLD');
    expect(sold.body.items).toHaveLength(0);

    const page1 = await request(app).get('/api/v1/auctions?limit=1');
    expect(page1.body.items).toHaveLength(1);
    expect(page1.body.nextCursor).not.toBeNull();
    const page2 = await request(app).get(`/api/v1/auctions?limit=1&cursor=${page1.body.nextCursor}`);
    expect(page2.body.items).toHaveLength(1);
    expect(page2.body.nextCursor).toBeNull();
  });

  it('shows one auction, and 404 for an unknown one', async () => {
    const { id } = await startAuction();
    const one = await request(app).get(`/api/v1/auctions/${id}`);
    expect(one.status).toBe(200);
    expect(one.body.auction.id).toBe(id);

    const missing = await request(app).get(`/api/v1/auctions/${'b'.repeat(24)}`);
    expect(missing.status).toBe(404);
  });

  it('shows your own auctions with your role, and needs login', async () => {
    const { seller, id } = await startAuction(STEADY);
    const buyer = await createTrader({ funds: 1_000_000 });
    await accept(buyer, id);

    expect((await request(app).get('/api/v1/auctions/mine')).status).toBe(401);

    const mine = await request(app).get('/api/v1/auctions/mine').set(seller.headers);
    expect(mine.body.items).toHaveLength(1);
    expect(mine.body.items[0].role).toBe('SELLER');

    const bought = await request(app).get('/api/v1/auctions/mine').set(buyer.headers);
    expect(bought.body.items[0].role).toBe('BUYER');
  });
});