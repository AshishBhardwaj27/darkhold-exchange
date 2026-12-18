
import { Order } from './order.model.js';
import { Trade } from './trade.model.js';
import { AssetUnit } from '../assets/assetUnit.model.js';
import { UNIT_STATUS } from '../assets/assets.constants.js';
import { Wallet } from '../wallet/wallet.model.js';
import { LedgerTransaction } from '../ledger/ledger.model.js';
import { verifyLedgerIntegrity } from '../ledger/ledger.integrity.js';
import { orderQueue } from '../../utils/keyedQueue.js';
import { getMarketState } from './marketState.js';
import { ORDER_STATUS, ACTIVE_STATUSES, SIDE } from './orders.constants.js';
import { verifyAuctionInvariants } from '../auctions/auctions.invariants.js';

const remainingOf = (order) => order.quantity - order.filledQuantity;
const isActive = (order) => ACTIVE_STATUSES.includes(order.status);

export async function inspectMarket(id) {
  const problems = [];
  const { book } = await getMarketState(id);
  for (const problem of book.checkInvariants()) problems.push(`engine: ${problem}`);

  // 1. Orders are individually sane
  const orders = await Order.find({ instrumentId: id }).lean();
  const active = new Map();
  for (const order of orders) {
    const remaining = remainingOf(order);
    const label = `order ${order._id}`;
    if (order.filledQuantity < 0 || order.filledQuantity > order.quantity) problems.push(`${label}: filledQuantity out of range`);
    if (order.status === ORDER_STATUS.ACCEPTED) problems.push(`${label}: stuck in ACCEPTED`);
    if (order.status === ORDER_STATUS.FILLED && remaining !== 0) problems.push(`${label}: FILLED but ${remaining} remains`);
    if (order.status === ORDER_STATUS.OPEN && order.filledQuantity !== 0) problems.push(`${label}: OPEN but partly filled`);
    if (order.status === ORDER_STATUS.PARTIALLY_FILLED && (order.filledQuantity === 0 || remaining === 0)) {
      problems.push(`${label}: PARTIALLY_FILLED with an impossible fill`);
    }
    if (isActive(order)) active.set(String(order._id), order);
  }

  // 2. The in-memory book matches the database (remaining quantities)
  const resting = new Map(book.restingOrders().map((o) => [o.id, o.remainingQuantity]));
  for (const [orderId, order] of active) {
    if (resting.get(orderId) !== remainingOf(order)) {
      problems.push(`order ${orderId}: book has ${resting.get(orderId) ?? 'nothing'}, database has ${remainingOf(order)} remaining`);
    }
  }
  for (const orderId of resting.keys()) {
    if (!active.has(orderId)) problems.push(`order ${orderId} is in the book but not active in the database`);
  }

  // 3. Locked tickets belong exactly to active sell orders
  const locked = await AssetUnit.find({ instrumentId: id, status: UNIT_STATUS.LOCKED_ORDER })
    .select('lockedByOrderId')
    .lean();
  const lockedBy = new Map();
  for (const unit of locked) {
    const key = String(unit.lockedByOrderId);
    lockedBy.set(key, (lockedBy.get(key) ?? 0) + 1);
  }
  for (const [orderId, order] of active) {
    if (order.side !== SIDE.SELL) continue;
    const held = lockedBy.get(orderId) ?? 0;
    if (held !== remainingOf(order)) problems.push(`sell order ${orderId}: holds ${held} tickets, needs ${remainingOf(order)}`);
    lockedBy.delete(orderId);
  }
  for (const [orderId, count] of lockedBy) {
    problems.push(`${count} ticket(s) locked by order ${orderId}, which is not an active sell order`);
  }
  const stray = await AssetUnit.countDocuments({ instrumentId: id, status: UNIT_STATUS.OWNED, lockedByOrderId: { $ne: null } });
  if (stray > 0) problems.push(`${stray} free ticket(s) still point at an order`);

  // 4. Trades: settled, numbered, consistent, and no ticket ever sold by a non-owner
  const trades = await Trade.find({ instrumentId: id }).sort({ sequence: 1 }).lean();
  const settled = new Set(
    (
      await LedgerTransaction.find({ uniqueRef: { $in: trades.map((t) => `settle:${t._id}`) } })
        .select('uniqueRef')
        .lean()
    ).map((t) => t.uniqueRef)
  );

  const filledByTrades = new Map();
  const lastBuyerOfUnit = new Map();
  let previousSequence = 0;
  for (const trade of trades) {
    const label = `trade ${trade._id}`;
    if (trade.sequence <= previousSequence) problems.push(`${label}: sequence ${trade.sequence} does not increase`);
    previousSequence = trade.sequence;
    if (!settled.has(`settle:${trade._id}`)) problems.push(`${label}: has no settlement in the ledger`);
    if (trade.unitIds.length !== trade.quantity) problems.push(`${label}: moved ${trade.unitIds.length} tickets for quantity ${trade.quantity}`);
    if (String(trade.buyerId) === String(trade.sellerId)) problems.push(`${label}: buyer and seller are the same user`);

    for (const orderId of [String(trade.buyOrderId), String(trade.sellOrderId)]) {
      filledByTrades.set(orderId, (filledByTrades.get(orderId) ?? 0) + trade.quantity);
    }
    for (const unitId of trade.unitIds) {
      const key = String(unitId);
      const previousBuyer = lastBuyerOfUnit.get(key);
      if (previousBuyer !== undefined && previousBuyer !== String(trade.sellerId)) {
        problems.push(`${label}: ticket ${key} was sold by someone who did not own it`);
      }
      lastBuyerOfUnit.set(key, String(trade.buyerId));
    }
  }
  for (const order of orders) {
    const fromTrades = filledByTrades.get(String(order._id)) ?? 0;
    if (fromTrades !== order.filledQuantity) {
      problems.push(`order ${order._id}: filled ${order.filledQuantity} but trades add up to ${fromTrades}`);
    }
  }
  const traded = await AssetUnit.find({ _id: { $in: [...lastBuyerOfUnit.keys()] } }).select('ownerId').lean();
  for (const unit of traded) {
    if (String(unit.ownerId) !== lastBuyerOfUnit.get(String(unit._id))) {
      problems.push(`ticket ${unit._id}: owner is not the buyer of its latest trade`);
    }
  }

  return { ok: problems.length === 0, problems, stats: { orders: orders.length, activeOrders: active.size, trades: trades.length } };
}

/** One market. Runs inside the market's queue, so no order is half-way through while we look. */
export function verifyMarketInvariants(instrumentId) {
  const id = String(instrumentId);
  return orderQueue.run(id, () => inspectMarket(id));
}

/** Locked money must equal what the active buy orders reserved, for every wallet. */
export async function verifyLockedFunds() {
  const problems = [];
  const buys = await Order.find({ side: SIDE.BUY, status: { $in: ACTIVE_STATUSES } })
    .select('userId quantity filledQuantity reservePricePaise')
    .lean();

  const expected = new Map();
  for (const order of buys) {
    const key = String(order.userId);
    expected.set(key, (expected.get(key) ?? 0) + order.reservePricePaise * remainingOf(order));
  }
  for (const wallet of await Wallet.find().select('userId lockedPaise').lean()) {
    const key = String(wallet.userId);
    const want = expected.get(key) ?? 0;
    if (wallet.lockedPaise !== want) problems.push(`wallet ${key}: ${wallet.lockedPaise} locked but active buy orders reserved ${want}`);
    expected.delete(key);
  }
  for (const [userId, amount] of expected) problems.push(`user ${userId}: active buy orders reserve ${amount} but there is no wallet`);
  return problems;
}

/** Everything at once. Run it when no orders are in flight (tests, maintenance, the CLI script). */
export async function verifyExchangeInvariants() {
  const problems = [];

  const ledger = await verifyLedgerIntegrity();
  problems.push(...ledger.problems.map((p) => `ledger: ${p}`));

  const instrumentIds = await Order.distinct('instrumentId');
  const markets = {};
  for (const id of instrumentIds) {
    const report = await verifyMarketInvariants(id);
    problems.push(...report.problems.map((p) => `market ${id}: ${p}`));
    markets[String(id)] = report.stats;
  }

  problems.push(...(await verifyLockedFunds()).map((p) => `funds: ${p}`));

  const auctions = await verifyAuctionInvariants();
  problems.push(...auctions.problems.map((p) => `auctions: ${p}`));

  return {
    ok: problems.length === 0,
    problems,
    stats: {
      ledger: ledger.stats,
      markets,
      auctions: auctions.stats,
    },
  };
}
