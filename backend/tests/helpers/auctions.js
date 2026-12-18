import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { expect } from 'vitest';
import { Auction } from '../../src/modules/auctions/auction.model.js';
import { AssetUnit } from '../../src/modules/assets/assetUnit.model.js';
import { createMarket, createTrader } from './market.js';

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function waitUntil(condition, timeout = 3000) {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeout) throw new Error('timed out waiting for a condition');
    await sleep(25);
  }
}

// Market: face value 2,000 rupees, cap 2,400 rupees, price step 1 rupee.
// Default terms: 2,200 down to 1,800 in steps of 100, one step every 5 seconds (4 steps, ends after 25 seconds).
export const terms = (instrument, overrides = {}) => ({
  instrumentId: String(instrument._id),
  quantity: 2,
  startPricePaise: 220_000,
  minPricePaise: 180_000,
  decrementPaise: 10_000,
  intervalSeconds: 5,
  ...overrides,
});
export const STEADY = { intervalSeconds: 3600 }; // the price will not move during a test

export function makeAuctionClient(app) {
  return {
    create: (trader, body, key = randomUUID()) =>
      request(app).post('/api/v1/auctions').set(trader.headers).set('Idempotency-Key', key).send(body),
    accept: (trader, id, key = randomUUID()) =>
      request(app).post(`/api/v1/auctions/${id}/accept`).set(trader.headers).set('Idempotency-Key', key),
    cancel: (trader, id) => request(app).delete(`/api/v1/auctions/${id}`).set(trader.headers),
  };
}

export async function unitStates(instrument, user) {
  const units = await AssetUnit.find({ instrumentId: instrument._id, ownerId: user._id }).lean();
  const counts = {};
  for (const unit of units) counts[unit.status] = (counts[unit.status] ?? 0) + 1;
  return counts;
}

/** Pretends `seconds` have already passed since the auction started. */
export async function age(auctionId, seconds) {
  const auction = await Auction.findById(auctionId).lean();
  await Auction.updateOne(
    { _id: auctionId },
    { $set: { startsAt: new Date(auction.startsAt.getTime() - seconds * 1000), endsAt: new Date(auction.endsAt.getTime() - seconds * 1000) } }
  );
}

export async function startAuction(client, overrides = {}, { units = 3 } = {}) {
  const { instrument, category } = await createMarket();
  const seller = await createTrader({ instrument, units });
  const res = await client.create(seller, terms(instrument, overrides));
  expect(res.status).toBe(201);
  return { instrument, category, seller, id: res.body.auction.id, auction: res.body.auction };
}