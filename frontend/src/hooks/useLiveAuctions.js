import { useCallback, useEffect, useRef, useState } from 'react';
import { useSocket } from '../context/SocketContext.jsx';
import { listAuctions } from '../api/auctions.js';
import { serverOffsetMs } from '../utils/auctionMath.js';

export const CLOSED_LINGER_MS = 6000; // a sold or ended auction stays visible this long, then disappears
const PAGE_SIZE = 20;
const JOIN_TIMEOUT_MS = 8000;

const byNewest = (a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0); // ids sort by creation time
const INITIAL = { phase: 'loading', error: null, items: [], nextCursor: null, loadingMore: false, offsetMs: 0 };

/** The live list of active auctions: loaded over REST, kept fresh by the `auction:created` and `auction:closed` events. */
export function useLiveAuctions() {
  const { socket } = useSocket();
  const [state, setState] = useState(INITIAL);
  const nextCursorRef = useRef(null);
  const syncRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    const touched = new Set(); // auctions an event told us about since this sync began (events are newer than the list)
    const timers = new Map(); // auction id -> timer that removes it after it closed

    const joinRoom = () =>
      new Promise((resolve, reject) => {
        socket.timeout(JOIN_TIMEOUT_MS).emit('auctions:join', {}, (err, reply) => {
          if (err) reject(err);
          else if (!reply?.ok) reject(new Error(reply?.error?.message ?? 'Could not watch auctions'));
          else resolve(reply);
        });
      });

    async function sync() {
      touched.clear();
      try {
        if (socket?.connected) await joinRoom(); // join first, THEN fetch, so nothing is missed in between
        const page = await listAuctions({ status: 'ACTIVE', limit: PAGE_SIZE });
        if (cancelled) return;
        nextCursorRef.current = page.nextCursor;
        setState((s) => ({
          phase: 'ready',
          error: null,
          loadingMore: false,
          nextCursor: page.nextCursor,
          offsetMs: serverOffsetMs(page.serverTime),
          items: [...s.items.filter((item) => touched.has(item.id)), ...page.items.filter((item) => !touched.has(item.id))].sort(byNewest),
        }));
      } catch (error) {
        if (!cancelled) setState((s) => ({ ...s, phase: s.items.length > 0 ? 'ready' : 'error', error }));
      }
    }

    const onCreated = ({ auction }) => {
      touched.add(auction.id);
      setState((s) => ({ ...s, items: [auction, ...s.items.filter((item) => item.id !== auction.id)].sort(byNewest) }));
    };

    const onClosed = ({ auction }) => {
      touched.add(auction.id); // the list we are still waiting for may show it as active: ignore that
      setState((s) => (s.items.some((item) => item.id === auction.id) ? { ...s, items: s.items.map((item) => (item.id === auction.id ? auction : item)) } : s));
      clearTimeout(timers.get(auction.id));
      timers.set(
        auction.id,
        setTimeout(() => setState((s) => ({ ...s, items: s.items.filter((item) => item.id !== auction.id) })), CLOSED_LINGER_MS)
      );
    };

    syncRef.current = sync;
    if (socket) {
      socket.on('auction:created', onCreated);
      socket.on('auction:closed', onClosed);
      socket.on('connect', sync); // also fires after a reconnect: the server forgot our room
    }
    if (!socket || socket.connected) sync();

    return () => {
      cancelled = true;
      for (const timer of timers.values()) clearTimeout(timer);
      if (socket) {
        socket.off('auction:created', onCreated);
        socket.off('auction:closed', onClosed);
        socket.off('connect', sync);
        if (socket.connected) socket.emit('auctions:leave', {});
      }
    };
  }, [socket]);

  const loadMore = useCallback(async () => {
    const cursor = nextCursorRef.current;
    if (!cursor) return;
    setState((s) => ({ ...s, loadingMore: true }));
    try {
      const page = await listAuctions({ status: 'ACTIVE', limit: PAGE_SIZE, cursor });
      nextCursorRef.current = page.nextCursor;
      setState((s) => {
        const known = new Set(s.items.map((item) => item.id));
        return { ...s, loadingMore: false, nextCursor: page.nextCursor, items: [...s.items, ...page.items.filter((item) => !known.has(item.id))].sort(byNewest) };
      });
    } catch (error) {
      setState((s) => ({ ...s, loadingMore: false, error }));
    }
  }, []);

  const retry = useCallback(() => {
    setState((s) => ({ ...s, phase: 'loading', error: null }));
    syncRef.current?.();
  }, []);

  return { ...state, loadMore, retry };
}
