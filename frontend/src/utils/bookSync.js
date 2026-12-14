// Keeping a live order book in step with the server (see docs/realtime.md). Pure functions, easy to test.

export const SNAPSHOT_DEPTH = 20; // how many levels per side the server sends in a snapshot
const MIN_LEVELS = 8;

const toMap = (levels) => new Map(levels.map((level) => [level.price, { quantity: level.quantity, orderCount: level.orderCount }]));

export function createBook(snapshot) {
  return {
    epoch: snapshot.epoch,
    seq: snapshot.seq,
    status: snapshot.status,
    bids: toMap(snapshot.bids),
    asks: toMap(snapshot.asks),
    // If a side was full, deeper levels exist that we do not know about.
    bidsTruncated: snapshot.bids.length >= SNAPSHOT_DEPTH,
    asksTruncated: snapshot.asks.length >= SNAPSHOT_DEPTH,
  };
}

/** 'apply' it, 'ignore' it (already seen), or 'resync' (we missed something or the book was rebuilt). */
export function checkUpdate(book, update) {
  if (update.epoch !== book.epoch) return 'resync';
  if (update.seq <= book.seq) return 'ignore';
  if (update.seq !== book.seq + 1) return 'resync';
  return 'apply';
}

/** Changes are absolute: quantity 0 removes the level, anything else replaces it. Returns a NEW book. */
export function applyUpdate(book, update) {
  const bids = new Map(book.bids);
  const asks = new Map(book.asks);
  for (const change of update.changes) {
    const side = change.side === 'BUY' ? bids : asks;
    if (change.quantity === 0) side.delete(change.price);
    else side.set(change.price, { quantity: change.quantity, orderCount: change.orderCount });
  }
  return { ...book, seq: update.seq, bids, asks };
}

/** We only ever received the top levels. When they are used up, ask for a fresh snapshot. */
export function isRunningLow(book) {
  return (book.bidsTruncated && book.bids.size < MIN_LEVELS) || (book.asksTruncated && book.asks.size < MIN_LEVELS);
}

/** Sorted best-first, with a running total on each level. */
export function toLadder(book, depth = SNAPSHOT_DEPTH) {
  const levels = (map, direction) =>
    [...map]
      .map(([price, level]) => ({ price, ...level }))
      .sort((a, b) => direction * (a.price - b.price))
      .slice(0, depth);

  const bids = levels(book.bids, -1);
  const asks = levels(book.asks, 1);
  for (const side of [bids, asks]) {
    let running = 0;
    for (const level of side) {
      running += level.quantity;
      level.cumulative = running;
    }
  }

  const bestBid = bids[0]?.price ?? null;
  const bestAsk = asks[0]?.price ?? null;
  return { bids, asks, bestBid, bestAsk, spread: bestBid !== null && bestAsk !== null ? bestAsk - bestBid : null };
}