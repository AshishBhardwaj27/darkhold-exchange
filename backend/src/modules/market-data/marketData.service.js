import mongoose from 'mongoose';
import { Instrument } from '../assets/instrument.model.js';
import { Trade } from '../orders/trade.model.js';
import { getMarketState } from '../orders/marketState.js';
import { orderQueue } from '../../utils/keyedQueue.js';
import { AppError } from '../../utils/AppError.js';
import { toPublicTrade } from './marketEvents.js';

const DAY_MS = 24 * 60 * 60 * 1000;

const notFound = () => AppError.notFound('Instrument not found', 'INSTRUMENT_NOT_FOUND');

/** (last - open) / open in basis points, exact integer maths. */
function changeBps(last, open) {
  if (!Number.isSafeInteger(last) || !Number.isSafeInteger(open) || open <= 0) return null;
  return Number((BigInt(last - open) * 10_000n) / BigInt(open));
}

/**
 * The aggregated order book plus the (epoch, seq) it belongs to.
 * It runs inside the market's queue, so it can never be taken between an order's two transactions.
 */
export async function getBookSnapshot(instrumentId, depth = 10) {
  const instrument = await Instrument.findById(instrumentId).select('status').lean();
  if (!instrument) throw notFound();

  const id = String(instrumentId);
  return orderQueue.run(id, async () => {
    const { book, epoch, bookSeq } = await getMarketState(id);
    return { status: instrument.status, epoch, seq: bookSeq, ...book.snapshot(depth) };
  });
}

/** [{ price, quantity }] best-first  ->  adds the running total, for the depth chart. */
export function toCumulative(levels) {
  let running = 0;
  return levels.map((level) => {
    running += level.quantity;
    return { price: level.price, quantity: level.quantity, cumulativeQuantity: running };
  });
}

export async function getDepth(instrumentId, levels) {
  const snapshot = await getBookSnapshot(instrumentId, levels);
  return {
    status: snapshot.status,
    epoch: snapshot.epoch,
    seq: snapshot.seq,
    bestBid: snapshot.bestBid,
    bestAsk: snapshot.bestAsk,
    spread: snapshot.spread,
    bids: toCumulative(snapshot.bids),
    asks: toCumulative(snapshot.asks),
  };
}

/** Newest first. `cursor` is a trade sequence number: return trades older than it. */
export async function getRecentTrades(instrumentId, { limit, cursor }) {
  if (!(await Instrument.exists({ _id: instrumentId }))) throw notFound();

  const filter = { instrumentId };
  if (cursor) filter.sequence = { $lt: cursor };

  const rows = await Trade.find(filter).sort({ sequence: -1 }).limit(limit + 1).lean();
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;

  return {
    items: page.map(toPublicTrade),
    nextCursor: hasMore ? page[page.length - 1].sequence : null,
  };
}

/** Last price and 24h statistics. Computed from REAL trades only; simulated ones are excluded. */
export async function getTicker(instrumentId) {
  const book = await getBookSnapshot(instrumentId, 1); // also gives a 404 for unknown markets

  const id = new mongoose.Types.ObjectId(instrumentId);
  const since = new Date(Date.now() - DAY_MS);
  const real = { instrumentId: id, source: 'REAL' };

  const [last, windowRows, first] = await Promise.all([
    Trade.findOne(real).sort({ sequence: -1 }).select('pricePaise executedAt').lean(),
    Trade.aggregate([
      { $match: { ...real, executedAt: { $gte: since } } },
      {
        $group: {
          _id: null,
          high: { $max: '$pricePaise' },
          low: { $min: '$pricePaise' },
          units: { $sum: '$quantity' },
          value: { $sum: { $multiply: ['$pricePaise', '$quantity'] } },
          trades: { $sum: 1 },
        },
      },
    ]),
    Trade.findOne({ ...real, executedAt: { $gte: since } }).sort({ sequence: 1 }).select('pricePaise').lean(),
  ]);

  const stats = windowRows[0] ?? null;
  const lastPrice = last?.pricePaise ?? null;
  const open = first?.pricePaise ?? null;
  const traded24h = stats !== null && lastPrice !== null && open !== null;

  return {
    instrumentId: String(instrumentId),
    basis: 'REAL_TRADES',
    lastPricePaise: lastPrice,
    lastTradeAt: last?.executedAt ?? null,
    open24hPaise: open,
    high24hPaise: stats?.high ?? null,
    low24hPaise: stats?.low ?? null,
    volume24hUnits: stats?.units ?? 0,
    volume24hValuePaise: stats?.value ?? 0,
    trades24h: stats?.trades ?? 0,
    change24hPaise: traded24h ? lastPrice - open : null,
    change24hBps: traded24h ? changeBps(lastPrice, open) : null,
    bestBidPaise: book.bestBid,
    bestAskPaise: book.bestAsk,
    spreadPaise: book.spread,
    asOf: new Date().toISOString(),
  };
}

/** One row per market for the marketplace list. Fine at demo scale (a handful of markets). */
export async function getMarketSummaries() {
  const since = new Date(Date.now() - DAY_MS);

  const [instruments, lasts, windows] = await Promise.all([
    Instrument.find().select('code name status isSeed').sort({ name: 1 }).lean(),
    Trade.aggregate([
      { $match: { source: 'REAL' } },
      { $sort: { instrumentId: -1, sequence: -1 } },
      { $group: { _id: '$instrumentId', price: { $first: '$pricePaise' }, at: { $first: '$executedAt' } } },
    ]),
    Trade.aggregate([
      { $match: { source: 'REAL', executedAt: { $gte: since } } },
      { $sort: { instrumentId: 1, sequence: 1 } },
      {
        $group: {
          _id: '$instrumentId',
          open: { $first: '$pricePaise' },
          high: { $max: '$pricePaise' },
          low: { $min: '$pricePaise' },
          units: { $sum: '$quantity' },
        },
      },
    ]),
  ]);

  const lastBy = new Map(lasts.map((row) => [String(row._id), row]));
  const windowBy = new Map(windows.map((row) => [String(row._id), row]));

  return {
    basis: 'REAL_TRADES',
    items: instruments.map((instrument) => {
      const key = String(instrument._id);
      const last = lastBy.get(key);
      const win = windowBy.get(key);
      return {
        instrumentId: key,
        code: instrument.code,
        name: instrument.name,
        status: instrument.status,
        isSeed: Boolean(instrument.isSeed),
        lastPricePaise: last?.price ?? null,
        high24hPaise: win?.high ?? null,
        low24hPaise: win?.low ?? null,
        volume24hUnits: win?.units ?? 0,
        change24hBps: win && last ? changeBps(last.price, win.open) : null,
      };
    }),
  };
}
