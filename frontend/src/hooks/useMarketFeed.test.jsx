import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { SocketContext } from '../context/SocketContext.jsx';
import { useMarketFeed } from './useMarketFeed.js';
import { getRecentTrades } from '../api/markets.js';

vi.mock('../api/markets.js');

const ID = 'i1';
const makeSnapshot = (over = {}) => ({
  instrumentId: ID, status: 'ACTIVE', epoch: 'e1', seq: 0,
  bids: [{ price: 190_000, quantity: 2, orderCount: 1 }],
  asks: [{ price: 220_000, quantity: 1, orderCount: 1 }],
  ...over,
});
const update = (seq, changes, epoch = 'e1') => ({ instrumentId: ID, epoch, seq, changes });
const buy = (price, quantity) => ({ side: 'BUY', price, quantity, orderCount: quantity ? 1 : 0 });
const sell = (price, quantity) => ({ side: 'SELL', price, quantity, orderCount: quantity ? 1 : 0 });

// A stand-in for the real socket: we decide what the "server" says.
class FakeSocket {
  constructor() {
    this.handlers = {};
    this.connected = true;
    this.sent = [];
    this.snapshot = () => makeSnapshot();
    this.ticker = () => ({ instrumentId: ID, lastPricePaise: null });
    this.gate = Promise.resolve(); // replace with a pending promise to hold the join reply back
  }
  on(event, fn) { (this.handlers[event] ??= new Set()).add(fn); }
  off(event, fn) { this.handlers[event]?.delete(fn); }
  receive(event, payload) { this.handlers[event]?.forEach((fn) => fn(payload)); }
  emit(event, payload) { this.sent.push([event, payload]); }
  timeout() {
    return {
      emit: (event, payload, ack) => {
        this.sent.push([event, payload]);
        this.gate.then(() => ack(null, { ok: true, book: this.snapshot(), ticker: this.ticker() }));
      },
    };
  }
  joins() { return this.sent.filter(([event]) => event === 'market:join').length; }
}

function setup(socket) {
  const wrapper = ({ children }) => <SocketContext.Provider value={{ socket, connected: true }}>{children}</SocketContext.Provider>;
  return renderHook(() => useMarketFeed(ID), { wrapper });
}
const ready = (result) => waitFor(() => expect(result.current.phase).toBe('ready'));

beforeEach(() => {
  vi.resetAllMocks();
  getRecentTrades.mockResolvedValue({ items: [{ sequence: 1, pricePaise: 200_000, quantity: 1, takerSide: 'BUY', executedAt: '2026-12-14T10:00:00Z' }] });
});

describe('useMarketFeed', () => {
  it('loads the snapshot and the recent trades', async () => {
    const socket = new FakeSocket();
    const { result } = setup(socket);
    await ready(result);

    expect(socket.sent[0]).toEqual(['market:join', { instrumentId: ID }]);
    expect(result.current.ladder.bids[0].price).toBe(190_000);
    expect(result.current.ladder.asks[0].price).toBe(220_000);
    expect(result.current.trades).toHaveLength(1);
  });

  it('applies consecutive updates and ignores ones it has already seen', async () => {
    const socket = new FakeSocket();
    const { result } = setup(socket);
    await ready(result);

    act(() => socket.receive('book:update', update(1, [sell(220_000, 5)])));
    expect(result.current.ladder.asks[0].quantity).toBe(5);

    act(() => socket.receive('book:update', update(1, [sell(220_000, 9)]))); // duplicate
    expect(result.current.ladder.asks[0].quantity).toBe(5);

    act(() => socket.receive('book:update', update(2, [sell(220_000, 0)])));
    expect(result.current.ladder.asks).toEqual([]);
    expect(socket.joins()).toBe(1); // no resync was needed
  });

  it('a skipped sequence number triggers a fresh join and snapshot', async () => {
    const socket = new FakeSocket();
    const { result } = setup(socket);
    await ready(result);

    socket.snapshot = () => makeSnapshot({ seq: 9, asks: [{ price: 225_000, quantity: 3, orderCount: 1 }] });
    act(() => socket.receive('book:update', update(3, [sell(220_000, 5)]))); // we never saw 1 and 2

    await waitFor(() => expect(socket.joins()).toBe(2));
    await waitFor(() => expect(result.current.ladder.asks[0].price).toBe(225_000));
  });

  it('a new epoch (the server rebuilt the book) triggers a fresh join', async () => {
    const socket = new FakeSocket();
    const { result } = setup(socket);
    await ready(result);

    socket.snapshot = () => makeSnapshot({ epoch: 'e2', seq: 0 });
    act(() => socket.receive('book:update', update(1, [sell(221_000, 1)], 'e2')));

    await waitFor(() => expect(socket.joins()).toBe(2));
  });

  it('keeps updates that arrive while the snapshot is still on its way', async () => {
    const socket = new FakeSocket();
    let release;
    socket.gate = new Promise((resolve) => { release = resolve; });
    const { result } = setup(socket);

    act(() => socket.receive('book:update', update(1, [sell(222_000, 4)]))); // before the snapshot arrives
    release();
    await ready(result);

    expect(result.current.ladder.asks.map((l) => l.price)).toEqual([220_000, 222_000]);
  });

  it('shows new trades first and never twice', async () => {
    const socket = new FakeSocket();
    const { result } = setup(socket);
    await ready(result);

    const trade = (sequence) => ({ sequence, pricePaise: 200_000 + sequence, quantity: 1, takerSide: 'SELL', executedAt: '2026-12-14T10:00:01Z' });
    act(() => socket.receive('trade:executed', { instrumentId: ID, trades: [trade(2), trade(3)] }));
    act(() => socket.receive('trade:executed', { instrumentId: ID, trades: [trade(3)] })); // duplicate

    expect(result.current.trades.map((t) => t.sequence)).toEqual([3, 2, 1]);
  });

  it('ignores events for other markets, and updates ticker and status', async () => {
    const socket = new FakeSocket();
    const { result } = setup(socket);
    await ready(result);

    act(() => socket.receive('book:update', { ...update(1, [sell(220_000, 8)]), instrumentId: 'other' }));
    expect(result.current.ladder.asks[0].quantity).toBe(1);

    act(() => socket.receive('ticker:update', { instrumentId: ID, lastPricePaise: 230_000 }));
    act(() => socket.receive('market:status', { instrumentId: ID, status: 'HALTED' }));
    expect(result.current.ticker.lastPricePaise).toBe(230_000);
    expect(result.current.status).toBe('HALTED');
  });

  it('joins again after a reconnect, and leaves the market on unmount', async () => {
    const socket = new FakeSocket();
    const { result, unmount } = setup(socket);
    await ready(result);

    act(() => socket.receive('connect')); // the connection came back: the server forgot our room
    await waitFor(() => expect(socket.joins()).toBe(2));

    unmount();
    expect(socket.sent.at(-1)).toEqual(['market:leave', { instrumentId: ID }]);
  });

  it('keeps ticker best bid, best ask and spread synced on non-trade book updates while preserving stats', async () => {
    const socket = new FakeSocket();
    socket.ticker = () => ({
      instrumentId: ID,
      lastPricePaise: 228_000,
      change24hBps: 133,
      high24hPaise: 228_000,
      low24hPaise: 225_000,
      volume24hUnits: 2,
      bestBidPaise: 190_000,
      bestAskPaise: 220_000,
      spreadPaise: 30_000,
    });
    const { result } = setup(socket);
    await ready(result);

    // Resting sell placed below best ask (no trade).
    act(() => socket.receive('book:update', update(1, [sell(215_000, 2)])));
    expect(result.current.ticker).toMatchObject({
      lastPricePaise: 228_000,
      change24hBps: 133,
      high24hPaise: 228_000,
      low24hPaise: 225_000,
      volume24hUnits: 2,
      bestBidPaise: 190_000,
      bestAskPaise: 215_000,
      spreadPaise: 25_000,
    });

    // Resting buy placed above best bid (no trade).
    act(() => socket.receive('book:update', update(2, [buy(200_000, 1)])));
    expect(result.current.ticker).toMatchObject({
      bestBidPaise: 200_000,
      bestAskPaise: 215_000,
      spreadPaise: 15_000,
    });

    // Resting sell cancelled -> falls back to 220_000 ask.
    act(() => socket.receive('book:update', update(3, [sell(215_000, 0)])));
    expect(result.current.ticker).toMatchObject({
      bestBidPaise: 200_000,
      bestAskPaise: 220_000,
      spreadPaise: 20_000,
    });

    // Empty asks -> bestAskPaise and spreadPaise become null.
    act(() => socket.receive('book:update', update(4, [sell(220_000, 0)])));
    expect(result.current.ticker).toMatchObject({
      bestBidPaise: 200_000,
      bestAskPaise: null,
      spreadPaise: null,
    });

    // Empty bids too -> both sides and spread null.
    act(() => socket.receive('book:update', update(5, [buy(200_000, 0), buy(190_000, 0)])));
    expect(result.current.ticker).toMatchObject({
      lastPricePaise: 228_000,
      volume24hUnits: 2,
      bestBidPaise: null,
      bestAskPaise: null,
      spreadPaise: null,
    });

    // A stale ticker:update cannot override the empty book quote.
    act(() => socket.receive('ticker:update', {
      instrumentId: ID,
      lastPricePaise: 230_000,
      volume24hUnits: 3,
      bestBidPaise: 190_000,
      bestAskPaise: 220_000,
      spreadPaise: 30_000,
    }));
    expect(result.current.ticker).toMatchObject({
      lastPricePaise: 230_000,
      volume24hUnits: 3,
      bestBidPaise: null,
      bestAskPaise: null,
      spreadPaise: null,
    });
  });
});