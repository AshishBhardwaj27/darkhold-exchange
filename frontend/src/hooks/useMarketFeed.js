import { useEffect, useRef, useState } from 'react';
import { useSocket } from '../context/SocketContext.jsx';
import { getRecentTrades } from '../api/markets.js';
import { createBook, applyUpdate, checkUpdate, isRunningLow, toLadder } from '../utils/bookSync.js';

const DEPTH = 20;
const MAX_TRADES = 50;
const MAX_SYNC_ATTEMPTS = 3;
const JOIN_TIMEOUT_MS = 8000;

const INITIAL = { phase: 'loading', error: null, ladder: null, status: null, ticker: null, trades: [] };

const withBookQuote = (ticker, ladder) =>
  ticker && ladder
    ? { ...ticker, bestBidPaise: ladder.bestBid, bestAskPaise: ladder.bestAsk, spreadPaise: ladder.spread }
    : ticker;

/**
 * A live view of one market: order book ladder, recent trades, ticker and status.
 * Follows the algorithm in docs/realtime.md: join the room first, take the snapshot, apply the updates that
 * arrived meanwhile, and start over (resync) whenever an update shows we missed something.
 */
export function useMarketFeed(instrumentId) {
  const { socket } = useSocket();
  const [state, setState] = useState(INITIAL);
  const retryRef = useRef(null);

  useEffect(() => {
    if (!socket || !instrumentId) return undefined;

    let cancelled = false;
    let book = null; // the live book; null while a snapshot is being fetched
    let buffer = []; // book updates that arrive while we wait for the snapshot
    let syncing = false;

    const joinMarket = () =>
      new Promise((resolve, reject) => {
        socket.timeout(JOIN_TIMEOUT_MS).emit('market:join', { instrumentId }, (err, reply) => {
          if (err) reject(err);
          else if (!reply?.ok) reject(new Error(reply?.error?.message ?? 'Could not join the market'));
          else resolve(reply);
        });
      });

    // One attempt. Returns 'again' when a buffered update proves we are out of step.
    async function attemptSync() {
      book = null;
      buffer = [];
      const [reply, recent] = await Promise.all([joinMarket(), getRecentTrades(instrumentId, { limit: 30 })]);
      if (cancelled) return 'ok';

      let next = createBook(reply.book);
      for (const update of buffer) {
        const verdict = checkUpdate(next, update);
        if (verdict === 'apply') next = applyUpdate(next, update);
        else if (verdict === 'resync') return 'again';
      }
      buffer = [];
      book = next;
      const ladder = toLadder(book, DEPTH);
      setState({
        phase: 'ready',
        error: null,
        ladder,
        status: book.status,
        ticker: withBookQuote(reply.ticker, ladder),
        trades: recent.items,
      });
      return 'ok';
    }

    async function sync() {
      if (syncing) return;
      syncing = true;
      try {
        for (let attempt = 1; attempt <= MAX_SYNC_ATTEMPTS && !cancelled; attempt += 1) {
          if ((await attemptSync()) === 'ok') return;
        }
        if (!cancelled) {
          setState((s) => ({ ...s, phase: s.ladder ? 'ready' : 'error', error: new Error('The order book kept changing while loading. Please retry.') }));
        }
      } catch (error) {
        if (!cancelled) setState((s) => ({ ...s, phase: s.ladder ? 'ready' : 'error', error }));
      } finally {
        syncing = false;
      }
    }

    const onBookUpdate = (update) => {
      if (update.instrumentId !== instrumentId) return;
      if (book === null) {
        buffer.push(update);
        return;
      }
      const verdict = checkUpdate(book, update);
      if (verdict === 'ignore') return;
      if (verdict === 'resync') {
        sync();
        return;
      }
      book = applyUpdate(book, update);
      if (isRunningLow(book)) {
        sync();
        return;
      }
      const ladder = toLadder(book, DEPTH);
      setState((s) => ({ ...s, ladder, ticker: withBookQuote(s.ticker, ladder) }));
    };

    const onTrades = ({ instrumentId: id, trades }) => {
      if (id !== instrumentId) return;
      setState((s) => {
        const known = new Set(s.trades.map((trade) => trade.sequence));
        const fresh = trades.filter((trade) => !known.has(trade.sequence)).reverse(); // newest first
        return { ...s, trades: [...fresh, ...s.trades].slice(0, MAX_TRADES) };
      });
    };
    const onTicker = (ticker) => {
      if (ticker.instrumentId === instrumentId) {
        setState((s) => ({ ...s, ticker: withBookQuote(ticker, s.ladder) }));
      }
    };
    const onStatus = ({ instrumentId: id, status }) => {
      if (id === instrumentId) setState((s) => ({ ...s, status }));
    };
    const onConnect = () => sync(); // also fires after a reconnect: the server forgot our room

    socket.on('book:update', onBookUpdate);
    socket.on('trade:executed', onTrades);
    socket.on('ticker:update', onTicker);
    socket.on('market:status', onStatus);
    socket.on('connect', onConnect);
    retryRef.current = sync;

    setState(INITIAL);
    if (socket.connected) sync();

    return () => {
      cancelled = true;
      socket.off('book:update', onBookUpdate);
      socket.off('trade:executed', onTrades);
      socket.off('ticker:update', onTicker);
      socket.off('market:status', onStatus);
      socket.off('connect', onConnect);
      if (socket.connected) socket.emit('market:leave', { instrumentId });
    };
  }, [socket, instrumentId]);

  return { ...state, retry: () => retryRef.current?.() };
}