import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import { SocketContext } from '../../context/SocketContext.jsx';
import { useMarketFeed } from '../../hooks/useMarketFeed.js';
import { getRecentTrades } from '../../api/markets.js';
import TickerBar from './TickerBar.jsx';

vi.mock('../../api/markets.js');

const ID = 'i1';

function makeSocket() {
  const handlers = {};
  return {
    connected: true,
    on(event, fn) { (handlers[event] ??= new Set()).add(fn); },
    off(event, fn) { handlers[event]?.delete(fn); },
    emit() {},
    receive(event, payload) { handlers[event]?.forEach((fn) => fn(payload)); },
    timeout() {
      return {
        emit: (_event, _payload, ack) =>
          ack(null, {
            ok: true,
            book: {
              instrumentId: ID,
              status: 'ACTIVE',
              epoch: 'e1',
              seq: 0,
              bids: [],
              asks: [{ price: 230_000, quantity: 1, orderCount: 1 }],
            },
            ticker: {
              instrumentId: ID,
              lastPricePaise: 228_000,
              change24hBps: 133,
              high24hPaise: 228_000,
              low24hPaise: 225_000,
              volume24hUnits: 2,
              bestBidPaise: null,
              bestAskPaise: 230_000,
              spreadPaise: null,
            },
          }),
      };
    },
  };
}

function Harness() {
  const feed = useMarketFeed(ID);
  return <TickerBar ticker={feed.ticker} halted={feed.status === 'HALTED'} />;
}

beforeEach(() => {
  vi.resetAllMocks();
  getRecentTrades.mockResolvedValue({ items: [] });
});

describe('TickerBar with live non-trade book updates', () => {
  it('updates Best bid / ask and Spread on resting order placement and cancellation while preserving stats', async () => {
    const socket = makeSocket();
    render(
      <SocketContext.Provider value={{ socket, connected: true }}>
        <Harness />
      </SocketContext.Provider>
    );

    await waitFor(() => expect(screen.getByText('— / ₹2,300.00')).toBeInTheDocument());
    expect(screen.getByText('2 tickets')).toBeInTheDocument();

    // Place a resting ask at ₹2,250.00 and a resting bid at ₹2,100.00 without a trade.
    act(() => {
      socket.receive('book:update', {
        instrumentId: ID,
        epoch: 'e1',
        seq: 1,
        changes: [{ side: 'SELL', price: 225_000, quantity: 2, orderCount: 1 }],
      });
    });
    expect(screen.getByText('— / ₹2,250.00')).toBeInTheDocument();

    act(() => {
      socket.receive('book:update', {
        instrumentId: ID,
        epoch: 'e1',
        seq: 2,
        changes: [{ side: 'BUY', price: 210_000, quantity: 1, orderCount: 1 }],
      });
    });
    expect(screen.getByText('₹2,100.00 / ₹2,250.00')).toBeInTheDocument();
    expect(screen.getByText('₹150.00')).toBeInTheDocument();
    expect(screen.getByText('+1.33%')).toBeInTheDocument();
    expect(screen.getByText('2 tickets')).toBeInTheDocument();

    // Cancel both resting orders and the remaining ask -> empty bids & asks show dashes.
    act(() => {
      socket.receive('book:update', {
        instrumentId: ID,
        epoch: 'e1',
        seq: 3,
        changes: [
          { side: 'SELL', price: 225_000, quantity: 0, orderCount: 0 },
          { side: 'SELL', price: 230_000, quantity: 0, orderCount: 0 },
          { side: 'BUY', price: 210_000, quantity: 0, orderCount: 0 },
        ],
      });
    });
    expect(screen.getByText('— / —')).toBeInTheDocument();
    expect(screen.getByText('2 tickets')).toBeInTheDocument();
  });
});
