import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { SocketContext } from '../context/SocketContext.jsx';
import { useLiveAuctions, CLOSED_LINGER_MS } from './useLiveAuctions.js';
import { listAuctions } from '../api/auctions.js';
import { FakeSocket } from '../test/fakeSocket.js';

vi.mock('../api/auctions.js');

const serverTime = '2026-12-20T10:00:00.000Z';
const auction = (id, over = {}) => ({
  id, instrumentId: 'i1', instrument: { id: 'i1', code: 'ARENA', name: 'Arena Cup' }, quantity: 2, status: 'ACTIVE',
  startPricePaise: 230_000, minPricePaise: 190_000, decrementPaise: 10_000, intervalSeconds: 10,
  startsAt: serverTime, endsAt: '2026-12-20T10:00:50.000Z', ...over,
}); // ids sort newest first, so "b" is newer than "a"
const page = (items, nextCursor = null) => ({ items, nextCursor, serverTime });

function setup(socket) {
  const wrapper = ({ children }) => <SocketContext.Provider value={{ socket, connected: true }}>{children}</SocketContext.Provider>;
  return renderHook(() => useLiveAuctions(), { wrapper });
}
const ready = (result) => waitFor(() => expect(result.current.phase).toBe('ready'));
const ids = (result) => result.current.items.map((item) => item.id);

beforeEach(() => {
  vi.resetAllMocks();
  listAuctions.mockResolvedValue(page([auction('b'), auction('a')]));
});
afterEach(() => vi.useRealTimers());

describe('useLiveAuctions', () => {
  it('joins the room first and only then loads the list', async () => {
    const socket = new FakeSocket();
    let release;
    socket.gate = new Promise((resolve) => { release = resolve; });
    const { result } = setup(socket);

    await waitFor(() => expect(socket.count('auctions:join')).toBe(1));
    expect(listAuctions).not.toHaveBeenCalled(); // still waiting for the join reply

    release();
    await ready(result);
    expect(listAuctions).toHaveBeenCalledWith({ status: 'ACTIVE', limit: 20 });
    expect(ids(result)).toEqual(['b', 'a']);
    expect(Math.abs(result.current.offsetMs - (Date.parse(serverTime) - Date.now()))).toBeLessThan(2000);
  });

  it('adds a new auction at the top', async () => {
    const socket = new FakeSocket();
    const { result } = setup(socket);
    await ready(result);

    act(() => socket.receive('auction:created', { auction: auction('c') }));
    expect(ids(result)).toEqual(['c', 'b', 'a']);
    act(() => socket.receive('auction:created', { auction: auction('c') })); // a duplicate changes nothing
    expect(ids(result)).toEqual(['c', 'b', 'a']);
  });

  it('shows a closed auction as closed, then removes it after a moment', async () => {
    const socket = new FakeSocket();
    const { result } = setup(socket);
    await ready(result);

    vi.useFakeTimers();
    act(() => socket.receive('auction:closed', { auction: auction('a', { status: 'SOLD', soldPricePaise: 200_000 }) }));
    expect(result.current.items.find((item) => item.id === 'a').status).toBe('SOLD');

    act(() => vi.advanceTimersByTime(CLOSED_LINGER_MS + 1));
    expect(ids(result)).toEqual(['b']);
  });

  it('does not let an older list overwrite what an event already said', async () => {
    const socket = new FakeSocket();
    let resolveList;
    listAuctions.mockReturnValue(new Promise((resolve) => { resolveList = resolve; }));
    const { result } = setup(socket);
    await waitFor(() => expect(socket.count('auctions:join')).toBe(1));

    act(() => socket.receive('auction:created', { auction: auction('c') })); // newer than the list we are waiting for
    act(() => socket.receive('auction:closed', { auction: auction('a', { status: 'SOLD' }) })); // the list will still say "active"
    await act(async () => resolveList(page([auction('b'), auction('a')])));

    await ready(result);
    expect(ids(result)).toEqual(['c', 'b']);
  });

  it('starts over after a reconnect', async () => {
    const socket = new FakeSocket();
    const { result } = setup(socket);
    await ready(result);

    act(() => socket.receive('connect'));
    await waitFor(() => expect(socket.count('auctions:join')).toBe(2));
    await waitFor(() => expect(listAuctions).toHaveBeenCalledTimes(2));
  });

  it('loads more pages without duplicates', async () => {
    const socket = new FakeSocket();
    listAuctions.mockResolvedValueOnce(page([auction('c')], 'cursor-1')).mockResolvedValueOnce(page([auction('c'), auction('b')], null));
    const { result } = setup(socket);
    await ready(result);
    expect(result.current.nextCursor).toBe('cursor-1');

    await act(async () => result.current.loadMore());
    expect(listAuctions).toHaveBeenLastCalledWith({ status: 'ACTIVE', limit: 20, cursor: 'cursor-1' });
    expect(ids(result)).toEqual(['c', 'b']);
    expect(result.current.nextCursor).toBeNull();
  });

  it('reports a load failure, and can retry', async () => {
    const socket = new FakeSocket();
    listAuctions.mockRejectedValueOnce(new Error('boom'));
    const { result } = setup(socket);
    await waitFor(() => expect(result.current.phase).toBe('error'));
    expect(result.current.error.message).toBe('boom');

    listAuctions.mockResolvedValue(page([auction('a')]));
    act(() => result.current.retry());
    await ready(result);
    expect(ids(result)).toEqual(['a']);
  });

  it('leaves the room when it unmounts', async () => {
    const socket = new FakeSocket();
    const { result, unmount } = setup(socket);
    await ready(result);
    unmount();
    expect(socket.sent).toContainEqual(['auctions:leave', {}]);
  });

  it('still loads the list when there is no socket', async () => {
    const { result } = setup(null);
    await ready(result);
    expect(ids(result)).toEqual(['b', 'a']);
  });
});
