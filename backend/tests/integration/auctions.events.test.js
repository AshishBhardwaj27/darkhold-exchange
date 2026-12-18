import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createApp } from '../../src/app.js';
import { eventBus, EVENTS } from '../../src/modules/websocket/eventBus.js';
import { sweepExpiredAuctions } from '../../src/modules/auctions/auctions.sweeper.js';
import { connectTestDb, clearDb, disconnectTestDb } from '../helpers/db.js';
import { createMarket, createTrader } from '../helpers/market.js';
import { makeAuctionClient, startAuction, terms, STEADY, age, sleep, waitUntil } from '../helpers/auctions.js';

const app = createApp();
const client = makeAuctionClient(app);

const created = [];
const closed = [];
const onCreated = (event) => created.push(event);
const onClosed = (event) => closed.push(event);

beforeAll(async () => {
  await connectTestDb();
  eventBus.on(EVENTS.AUCTION_CREATED, onCreated);
  eventBus.on(EVENTS.AUCTION_CLOSED, onClosed);
});
beforeEach(async () => {
  await clearDb();
  created.length = 0;
  closed.length = 0;
});
afterAll(async () => {
  eventBus.off(EVENTS.AUCTION_CREATED, onCreated);
  eventBus.off(EVENTS.AUCTION_CLOSED, onClosed);
  await disconnectTestDb();
});

describe('auction events', () => {
  it('announces a new auction once, and not again when the request is replayed', async () => {
    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 3 });
    const key = randomUUID();
    await client.create(seller, terms(instrument), key);
    await client.create(seller, terms(instrument), key);
    await sleep(150);
    expect(created).toHaveLength(1);
    expect(created[0].auction).toMatchObject({ status: 'ACTIVE', quantity: 2 });
    expect(created[0].auction).not.toHaveProperty('sellerId');
  });

  it('announces a sale once, after it committed, with the private details the notifications need', async () => {
    const { seller, id } = await startAuction(client, STEADY);
    const buyer = await createTrader({ funds: 1_000_000 });
    const key = randomUUID();
    await client.accept(buyer, id, key);
    await client.accept(buyer, id, key); // replay
    await waitUntil(() => closed.length >= 1);
    await sleep(150);

    expect(closed).toHaveLength(1);
    expect(closed[0]).toMatchObject({
      reason: 'SOLD',
      byAdmin: false,
      sellerId: String(seller.user._id),
      buyerId: String(buyer.user._id),
      purchase: { pricePaise: 220_000, quantity: 2, totalPaise: 440_000 },
      auction: { id, status: 'SOLD', soldPricePaise: 220_000 },
    });
    expect(closed[0].auction).not.toHaveProperty('buyerId'); // the public shape never carries user ids
  });

  it('announces nothing when a purchase fails', async () => {
    const { id } = await startAuction(client, STEADY);
    const poor = await createTrader({ funds: 100_000 });
    expect((await client.accept(poor, id)).status).toBe(422);
    await sleep(200);
    expect(closed).toHaveLength(0);
  });

  it('announces an expiry exactly once, even when two sweeps run at the same time', async () => {
    const { id } = await startAuction(client);
    await age(id, 30);
    await Promise.all([sweepExpiredAuctions(), sweepExpiredAuctions()]);
    await waitUntil(() => closed.length >= 1);
    await sleep(150);
    expect(closed).toHaveLength(1);
    expect(closed[0]).toMatchObject({ reason: 'EXPIRED', auction: { id, status: 'EXPIRED' } });
  });

  it('announces a seller cancellation once, and not when cancelling again', async () => {
    const { seller, id } = await startAuction(client, STEADY);
    await client.cancel(seller, id);
    await client.cancel(seller, id); // safe repeat
    await waitUntil(() => closed.length >= 1);
    await sleep(150);
    expect(closed).toHaveLength(1);
    expect(closed[0]).toMatchObject({ reason: 'CANCELLED', byAdmin: false });
  });
});