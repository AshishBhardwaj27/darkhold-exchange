import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll } from 'vitest';
import { createServer } from 'node:http';
import mongoose from 'mongoose';
import request from 'supertest';
import { io as connect } from 'socket.io-client';
import { createApp } from '../../src/app.js';
import { attachWebsocket, MAX_MARKETS_PER_SOCKET } from '../../src/modules/websocket/websocket.server.js';
import { Trade } from '../../src/modules/orders/trade.model.js';
import { ROLE } from '../../src/modules/users/user.constants.js';
import { resetAllMarkets } from '../../src/modules/orders/marketState.js';
import { connectTestDb, clearDb, disconnectTestDb } from '../helpers/db.js';
import { createUserDirect, tokenFor, bearer } from '../helpers/auth.js';
import { createCategoryDirect, createInstrumentDirect } from '../helpers/catalog.js';
import { createMarket, createTrader, makeClient, sellLimit, buyLimit } from '../helpers/market.js';

const app = createApp();
const { place } = makeClient(app);

let httpServer;
let ws;
let url;
const clients = [];

beforeAll(async () => {
  await connectTestDb();
  httpServer = createServer(app);
  ws = attachWebsocket(httpServer);
  await new Promise((resolve) => httpServer.listen(0, resolve));
  url = `http://localhost:${httpServer.address().port}`;
});
beforeEach(async () => {
  await clearDb();
  resetAllMarkets();
});
afterEach(() => {
  clients.splice(0).forEach((socket) => socket.close());
});
afterAll(async () => {
  await ws.close();
  await disconnectTestDb();
});

// ---- helpers ----
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function connectClient(token) {
  const socket = connect(url, { auth: token ? { token } : {}, transports: ['websocket'], forceNew: true, reconnection: false });
  clients.push(socket);
  return new Promise((resolve, reject) => {
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', reject);
  });
}

const emitAck = (socket, event, payload) => new Promise((resolve) => socket.emit(event, payload, resolve));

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

function collect(socket, ...events) {
  const seen = [];
  for (const event of events) socket.on(event, (payload) => seen.push({ event, payload }));
  return seen;
}

async function waitUntil(condition, timeout = 3000) {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeout) throw new Error('timed out waiting for a condition');
    await sleep(25);
  }
}

const join = (socket, instrument) => emitAck(socket, 'market:join', { instrumentId: String(instrument._id) });

describe('connecting', () => {
  it('lets anonymous clients connect, and refuses bad or revoked tokens', async () => {
    await expect(connectClient()).resolves.toBeDefined();

    const bad = await connectClient('garbage').catch((err) => err);
    expect(bad.data.code).toBe('INVALID_TOKEN');

    const user = await createUserDirect();
    const token = tokenFor(user);
    await expect(connectClient(token)).resolves.toBeDefined();

    await request(app).post('/api/v1/auth/logout').set(bearer(token));
    const revoked = await connectClient(token).catch((err) => err);
    expect(revoked.data.code).toBe('SESSION_REVOKED');
  });
});

describe('joining a market', () => {
    it('enforces the market subscription limit during concurrent joins', async () => {
    const category = await createCategoryDirect();
    const client = await connectClient();

    const instruments = [];
    for (let i = 0; i < MAX_MARKETS_PER_SOCKET + 1; i += 1) {
      instruments.push(await createInstrumentDirect({ category }));
    }

    const replies = await Promise.all(
      instruments.map((instrument) => join(client, instrument))
    );

    expect(replies.filter((reply) => reply.ok)).toHaveLength(MAX_MARKETS_PER_SOCKET);
    expect(replies.filter((reply) => reply.error?.code === 'TOO_MANY_MARKETS')).toHaveLength(1);
  });
  it('returns the book snapshot and the ticker; bad requests are refused', async () => {
    const { instrument } = await createMarket();
    const client = await connectClient();

    const joined = await join(client, instrument);
    expect(joined.ok).toBe(true);
    expect(joined.book).toMatchObject({ status: 'ACTIVE', seq: 0, bids: [], asks: [] });
    expect(typeof joined.book.epoch).toBe('string');
    expect(joined.ticker).toMatchObject({ basis: 'REAL_TRADES', lastPricePaise: null });

    for (const payload of [undefined, {}, { instrumentId: 'nope' }, { instrumentId: String(instrument._id), extra: 1 }]) {
      const reply = await emitAck(client, 'market:join', payload);
      expect(reply).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    }
    const unknown = await emitAck(client, 'market:join', { instrumentId: 'a'.repeat(24) });
    expect(unknown).toMatchObject({ ok: false, error: { code: 'INSTRUMENT_NOT_FOUND' } });
  });

  it('limits how many markets one socket can watch, and rate-limits event floods', async () => {
    const category = await createCategoryDirect();
    const client = await connectClient();

    const instruments = [];
    for (let i = 0; i < MAX_MARKETS_PER_SOCKET + 1; i += 1) instruments.push(await createInstrumentDirect({ category }));
    for (const instrument of instruments.slice(0, MAX_MARKETS_PER_SOCKET)) {
      expect((await join(client, instrument)).ok).toBe(true);
    }
    const tooMany = await join(client, instruments[MAX_MARKETS_PER_SOCKET]);
    expect(tooMany).toMatchObject({ ok: false, error: { code: 'TOO_MANY_MARKETS' } });

    const flood = await Promise.all(Array.from({ length: 40 }, () => join(client, instruments[0])));
    expect(flood.some((reply) => reply.error?.code === 'RATE_LIMITED')).toBe(true);
  });
});

describe('live market events', () => {
  it('pushes book updates with consecutive sequence numbers', async () => {
    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 5 });
    const client = await connectClient();
    const joined = await join(client, instrument);

    const updates = [];
    client.on('book:update', (update) => updates.push(update));
    for (let i = 0; i < 5; i += 1) await place(seller, sellLimit(instrument, 220_000 + i * 1_000, 1));
    await waitUntil(() => updates.length === 5);

    expect(updates.map((u) => u.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(new Set(updates.map((u) => u.epoch))).toEqual(new Set([joined.book.epoch]));
    expect(updates[0]).toMatchObject({
      instrumentId: String(instrument._id),
      changes: [{ side: 'SELL', price: 220_000, quantity: 1, orderCount: 1 }],
    });
  });

  it('a trade produces a book update, an anonymous trade event and a ticker update', async () => {
    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 2 });
    const buyer = await createTrader({ funds: 1_000_000 });
    const client = await connectClient();
    await join(client, instrument);
    await place(seller, sellLimit(instrument, 220_000, 2));

    const bookUpdate = waitFor(client, 'book:update', { where: (u) => u.seq === 2 });
    const trade = waitFor(client, 'trade:executed');
    const ticker = waitFor(client, 'ticker:update');
    await place(buyer, buyLimit(instrument, 220_000, 1));

    expect((await bookUpdate).changes).toEqual([{ side: 'SELL', price: 220_000, quantity: 1, orderCount: 1 }]);

    const { trades } = await trade;
    expect(trades).toHaveLength(1);
    expect(trades[0]).toMatchObject({ sequence: 1, pricePaise: 220_000, quantity: 1, takerSide: 'BUY', source: 'REAL' });
    for (const secret of ['buyerId', 'sellerId', 'buyOrderId', 'sellOrderId']) expect(trades[0]).not.toHaveProperty(secret);

    expect(await ticker).toMatchObject({ lastPricePaise: 220_000, volume24hUnits: 1, trades24h: 1 });
  });

  it('private order updates and notifications go only to the people involved', async () => {
    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 2 });
    const buyer = await createTrader({ funds: 1_000_000 });
    const stranger = await createTrader({ funds: 1_000 });

    const sellerSocket = await connectClient(tokenFor(seller.user));
    const buyerSocket = await connectClient(tokenFor(buyer.user));
    const strangerSocket = await connectClient(tokenFor(stranger.user));
    const anonymous = await connectClient();
    await place(seller, sellLimit(instrument, 220_000, 2));

    const sellerOrder = waitFor(sellerSocket, 'order:update', { where: (e) => e.order.status === 'PARTIALLY_FILLED' });
    const sellerNote = waitFor(sellerSocket, 'notification');
    const buyerOrder = waitFor(buyerSocket, 'order:update', { where: (e) => e.order.status === 'FILLED' });
    const buyerNote = waitFor(buyerSocket, 'notification');
    const others = [collect(strangerSocket, 'order:update', 'notification'), collect(anonymous, 'order:update', 'notification')];

    await place(buyer, buyLimit(instrument, 220_000, 1));

    expect((await sellerOrder).order).toMatchObject({ side: 'SELL', filledQuantity: 1, remainingQuantity: 1 });
    expect(await sellerNote).toMatchObject({ type: 'TRADE_EXECUTED', title: 'Sale completed' });
    expect((await buyerOrder).order).toMatchObject({ side: 'BUY', status: 'FILLED' });
    const note = await buyerNote;
    expect(note).toMatchObject({ type: 'TRADE_EXECUTED', title: 'Purchase completed' });
    expect(note.message).toContain('₹2,200.00');

    await sleep(300);
    expect(others).toEqual([[], []]);
  });

  it('stops sending events after leaving a market', async () => {
    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 2 });
    const client = await connectClient();
    await join(client, instrument);
    await emitAck(client, 'market:leave', { instrumentId: String(instrument._id) });

    const seen = collect(client, 'book:update', 'trade:executed', 'ticker:update');
    await place(seller, sellLimit(instrument, 220_000, 1));
    await sleep(300);
    expect(seen).toEqual([]);
  });

  it('publishes nothing for an order that failed to settle, and the epoch changes so clients resync', async () => {
    const { instrument } = await createMarket();
    const seller = await createTrader({ instrument, units: 2 });
    const buyer = await createTrader({ funds: 1_000_000 });
    const client = await connectClient();
    const joined = await join(client, instrument);

    const restingUpdate = waitFor(client, 'book:update', { where: (u) => u.seq === 1 });
    await place(seller, sellLimit(instrument, 200_000, 2));
    await restingUpdate; // the resting sell (seq 1)

    // Sabotage settlement: a stray trade already uses sequence number 1.
    const stray = new mongoose.Types.ObjectId();
    await Trade.collection.insertOne({
      instrumentId: instrument._id, sequence: 1, pricePaise: 1, quantity: 1,
      buyOrderId: stray, sellOrderId: stray, buyerId: stray, sellerId: stray, takerOrderId: stray,
      takerSide: 'BUY', unitIds: [], ledgerTxnId: new mongoose.Types.ObjectId(), source: 'REAL', executedAt: new Date(),
    });

    const seen = collect(client, 'book:update', 'trade:executed');
    const failed = await place(buyer, buyLimit(instrument, 200_000, 1));
    expect(failed.status).toBe(500);
    await sleep(400);
    expect(seen).toEqual([]); // nobody heard about the order that never happened

    const update = waitFor(client, 'book:update');
    const ok = await place(buyer, buyLimit(instrument, 200_000, 1));
    expect(ok.body.order.status).toBe('FILLED');

    const next = await update;
    expect(next.epoch).not.toBe(joined.book.epoch); // the book was rebuilt: refetch the snapshot
    expect(next.seq).toBe(1);
  });

  it('announces a halted and resumed market to the room', async () => {
    const { instrument } = await createMarket();
    const admin = bearer(tokenFor(await createUserDirect({ role: ROLE.ADMIN })));
    const client = await connectClient();
    await join(client, instrument);

    const halted = waitFor(client, 'market:status', { where: (e) => e.status === 'HALTED' });
    await request(app).post(`/api/v1/admin/markets/${instrument._id}/halt`).set(admin);
    expect(await halted).toEqual({ instrumentId: String(instrument._id), status: 'HALTED' });

    const resumed = waitFor(client, 'market:status', { where: (e) => e.status === 'ACTIVE' });
    await request(app).post(`/api/v1/admin/markets/${instrument._id}/resume`).set(admin);
    await resumed;
  });

  it('closes a user\'s live connections when they log out', async () => {
    const user = await createUserDirect();
    const token = tokenFor(user);
    const client = await connectClient(token);

    const disconnected = waitFor(client, 'disconnect');
    await request(app).post('/api/v1/auth/logout').set(bearer(token));
    expect(await disconnected).toBe('io server disconnect');
  });
    it('disconnects all active user sockets when an admin suspends the account', async () => {
    const user = await createUserDirect();
    const token = tokenFor(user);
    const admin = bearer(tokenFor(await createUserDirect({ role: ROLE.ADMIN })));

    const first = await connectClient(token);
    const second = await connectClient(token);
    const anonymous = await connectClient();

    const firstDisconnected = waitFor(first, 'disconnect');
    const secondDisconnected = waitFor(second, 'disconnect');

    const suspended = await request(app)
      .patch(`/api/v1/admin/users/${user._id}/status`)
      .set(admin)
      .send({ status: 'SUSPENDED' });

    expect(suspended.status).toBe(200);
    expect(suspended.body.user.status).toBe('SUSPENDED');

    expect(await firstDisconnected).toBe('io server disconnect');
    expect(await secondDisconnected).toBe('io server disconnect');

    expect(anonymous.connected).toBe(true);

    const revoked = await connectClient(token).catch((err) => err);
    expect(revoked.data.code).toBe('SESSION_REVOKED');
  });
});