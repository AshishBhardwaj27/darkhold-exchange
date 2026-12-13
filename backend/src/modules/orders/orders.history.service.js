import { Order } from './order.model.js';
import { Trade } from './trade.model.js';
import { Instrument } from '../assets/instrument.model.js';
import { ORDER_STATUS, ACTIVE_STATUSES, SIDE } from './orders.constants.js';
import { toOrderView } from './orders.service.js';
import { mulPaise } from '../../utils/money.js';

const VIEW_STATUSES = {
  all: Object.values(ORDER_STATUS),
  open: [...ACTIVE_STATUSES],
  history: [ORDER_STATUS.FILLED, ORDER_STATUS.CANCELLED],
};

async function loadInstruments(ids) {
  const unique = [...new Set(ids.map(String))];
  const instruments = await Instrument.find({ _id: { $in: unique } }).select('code name').lean();
  return new Map(
    instruments.map((i) => [String(i._id), { id: String(i._id), code: i.code, name: i.name }])
  );
}

/** orderId -> total value traded so far (sum of price x quantity, exact integer paise). */
async function loadFilledValues(orderIds) {
  const totals = (field) =>
    Trade.aggregate([
      { $match: { [field]: { $in: orderIds } } },
      { $group: { _id: `$${field}`, value: { $sum: { $multiply: ['$pricePaise', '$quantity'] } } } },
    ]);

  const [asBuyer, asSeller] = await Promise.all([totals('buyOrderId'), totals('sellOrderId')]);
  const values = new Map();
  for (const row of [...asBuyer, ...asSeller]) values.set(String(row._id), row.value);
  return values;
}

export async function listMyOrders(userId, { view, status, instrumentId, side, limit, cursor }) {
  let statuses = VIEW_STATUSES[view];
  if (status) statuses = statuses.filter((s) => s === status); // may become empty: matches nothing

  const filter = { userId, status: { $in: statuses } };
  if (instrumentId) filter.instrumentId = instrumentId;
  if (side) filter.side = side;
  if (cursor) filter._id = { $lt: cursor };

  const rows = await Order.find(filter).sort({ _id: -1 }).limit(limit + 1).lean();
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;

  const [instruments, filledValues] = await Promise.all([
    loadInstruments(page.map((order) => order.instrumentId)),
    loadFilledValues(page.map((order) => order._id)),
  ]);

  return {
    items: page.map((order) => ({
      ...toOrderView(order),
      instrument: instruments.get(String(order.instrumentId)) ?? null,
      filledValuePaise: filledValues.get(String(order._id)) ?? 0,
    })),
    nextCursor: hasMore ? String(page[page.length - 1]._id) : null,
  };
}

/** My purchases and sales, from my side. The counterparty is never revealed. */
export async function listMyTrades(userId, { side, instrumentId, limit, cursor }) {
  const mine =
    side === SIDE.BUY
      ? { buyerId: userId }
      : side === SIDE.SELL
        ? { sellerId: userId }
        : { $or: [{ buyerId: userId }, { sellerId: userId }] };

  const filter = { ...mine };
  if (instrumentId) filter.instrumentId = instrumentId;
  if (cursor) filter._id = { $lt: cursor };

  const rows = await Trade.find(filter).sort({ _id: -1 }).limit(limit + 1).lean();
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const instruments = await loadInstruments(page.map((trade) => trade.instrumentId));

  return {
    items: page.map((trade) => {
      const iAmBuyer = String(trade.buyerId) === String(userId);
      const mySide = iAmBuyer ? SIDE.BUY : SIDE.SELL;
      return {
        id: String(trade._id),
        instrumentId: String(trade.instrumentId),
        instrument: instruments.get(String(trade.instrumentId)) ?? null,
        sequence: trade.sequence,
        side: mySide,
        role: trade.takerSide === mySide ? 'TAKER' : 'MAKER',
        orderId: String(iAmBuyer ? trade.buyOrderId : trade.sellOrderId),
        pricePaise: trade.pricePaise,
        quantity: trade.quantity,
        totalPaise: mulPaise(trade.pricePaise, trade.quantity),
        source: trade.source,
        executedAt: trade.executedAt,
      };
    }),
    nextCursor: hasMore ? String(page[page.length - 1]._id) : null,
  };
}