import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll } from 'vitest';
import { createServer } from 'node:http';
import { io as connect } from 'socket.io-client';
import { createApp } from '../../src/app.js';
import { attachWebsocket } from '../../src/modules/websocket/websocket.server.js';
import { sweepExpiredAuctions } from '../../src/modules/auctions/auctions.sweeper.js';
import { connectTestDb, clearDb, disconnectTestDb } from '../helpers/db.js';
import { tokenFor } from '../helpers/auth.js';
import { createMarket, createTrader } from '../helpers/market.js';
import { makeAuctionClient, startAuction, terms, STEADY, age, sleep } from '../helpers/auctions.js';

const app = createApp();
const client = makeAuctionClient(app);

let httpServer;
let ws;
let url;
const sockets = [];

beforeAll(async () => {
  await connectTestDb();
  httpServer = createServer(app);
  ws = attachWebsocket(httpServer);
  await new Promise((resolve) => httpServer.listen(0, resolve));
  url = `http://localhost:${httpServer.address().port}`;
});
beforeEach(clearDb);
afterEach(() => sockets.splice(0).forEach((socket) => socket.close()));
afterAll(async () => {
  await ws.close();
  await disconnectTestDb();
});

function connectClient(token) {
  const socket = connect(url, { auth: token ? { token } : {}, transports: ['websocket'], forceNew: true, reconnection: false });
  sockets.push(socket);
  return new Promise((resolve, reject) => {
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', reject);
  });
}
const emitAck = (socket, event, payload) => new Promise((resolve) => socket.emit(event, payload, resolve));
const collect = (socket, ...events) => {
  const seen = [];
  for (const event of events) socket.on(event, (payload) => seen.push({ event, payload }));
  return seen;
};
function waitFor(socket, event, { where = () => true, timeout = 3000 } = {}) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`timed out waiting for "${event}"`));
    }, timeout);
    function handler(payload) {
      if (!where(payload)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(payload);
    }
    socket.on(event, handler);
  });
}
const watch = async () => {
  const socket = await connectClient();
  expect(await emitAck(socket, 'auctions:join', {})).toMatchObject({ ok: true });
  return socket;
};

describe('watching auctions', () => {
  it('lets anyone join, and tells watchers about a new auction without exposing the seller', async () => {
    const watcher = await watch();
    const joined = emitAck(watcher, 'auctions:join', {});
    expect((await joined).serverTime).toEqual(expect.any(String)); // joining twice is harmless

    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 2 });
    const heard = waitFor(watcher, 'auction:created');
    const res = await client.create(seller, terms(instrument, STEADY));

    const event = await heard;
    expect(event.auction.id).toBe(res.body.auction.id);
    expect(event.auction.instrument.code).toBe(instrument.code);
    expect(event.auction).not.toHaveProperty('sellerId');
  });

  it('tells watchers about a sale, and only the seller and buyer get notifications', async () => {
    const { seller, id } = await startAuction(client, STEADY);
    const buyer = await createTrader({ funds: 1_000_000 });
    const outsider = await createTrader({ funds: 0 });

    const watcher = await watch();
    const sellerSocket = await connectClient(tokenFor(seller.user));
    const buyerSocket = await connectClient(tokenFor(buyer.user));
    const outsiderSocket = await connectClient(tokenFor(outsider.user));
    const outsiderSeen = collect(outsiderSocket, 'notification', 'auction:closed');

    const closedEvent = waitFor(watcher, 'auction:closed');
    const sellerNote = waitFor(sellerSocket, 'notification');
    const buyerNote = waitFor(buyerSocket, 'notification');
    expect((await client.accept(buyer, id)).status).toBe(201);

    expect((await closedEvent).auction).toMatchObject({ id, status: 'SOLD', soldPricePaise: 220_000 });
    expect(await sellerNote).toMatchObject({ type: 'AUCTION_SOLD', data: { auctionId: id, totalPaise: 440_000 } });
    expect(await buyerNote).toMatchObject({ type: 'AUCTION_PURCHASED', data: { auctionId: id } });

    await sleep(200);
    expect(outsiderSeen).toEqual([]); // never joined the room, and the notifications were not theirs
  });

  it('tells the seller and the watchers when an auction ends unsold', async () => {
    const { seller, id } = await startAuction(client);
    await age(id, 30);
    const watcher = await watch();
    const sellerSocket = await connectClient(tokenFor(seller.user));

    const closedEvent = waitFor(watcher, 'auction:closed');
    const sellerNote = waitFor(sellerSocket, 'notification');
    await sweepExpiredAuctions();

    expect((await closedEvent).auction).toMatchObject({ id, status: 'EXPIRED' });
    expect(await sellerNote).toMatchObject({ type: 'AUCTION_EXPIRED' });
  });

  it('informs watchers of a seller cancellation but sends the seller no notification', async () => {
    const { seller, id } = await startAuction(client, STEADY);
    const watcher = await watch();
    const sellerSocket = await connectClient(tokenFor(seller.user));
    const sellerSeen = collect(sellerSocket, 'notification');

    const closedEvent = waitFor(watcher, 'auction:closed');
    await client.cancel(seller, id);
    expect((await closedEvent).auction).toMatchObject({ id, status: 'CANCELLED' });
    await sleep(200);
    expect(sellerSeen).toEqual([]);
  });

  it('stops sending events after leaving', async () => {
    const watcher = await watch();
    const seen = collect(watcher, 'auction:created');
    expect(await emitAck(watcher, 'auctions:leave', {})).toEqual({ ok: true });

    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 2 });
    await client.create(seller, terms(instrument, STEADY));
    await sleep(300);
    expect(seen).toEqual([]);
  });
});