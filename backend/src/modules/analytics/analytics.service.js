import { RejectedOrder } from './rejectedOrder.model.js';
import { logger } from '../../config/logger.js';

/**
 * Best-effort: recording a rejection must never break the reply the user is waiting for.
 * M5 calls this OUTSIDE the order's transaction (that transaction is being rolled back).
 */
export async function recordRejectedOrder(attempt) {
  try {
    await RejectedOrder.create({ ...attempt });
  } catch (err) {
    logger.warn({ err }, 'Could not record rejected order');
  }
}

export async function listRejectedOrders({ reasonCode, instrumentId, limit, cursor }) {
  const filter = {};
  if (reasonCode) filter.reasonCode = reasonCode;
  if (instrumentId) filter.instrumentId = instrumentId;
  if (cursor) filter._id = { $lt: cursor };

  const rows = await RejectedOrder.find(filter).sort({ _id: -1 }).limit(limit + 1).lean();
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;

  return {
    items: page.map((row) => ({
      id: String(row._id),
      userId: row.userId ? String(row.userId) : null,
      instrumentId: row.instrumentId ? String(row.instrumentId) : null,
      side: row.side,
      type: row.type,
      pricePaise: row.pricePaise,
      quantity: row.quantity,
      reasonCode: row.reasonCode,
      message: row.message,
      details: row.details ?? null,
      createdAt: row.createdAt,
    })),
    nextCursor: hasMore ? String(page[page.length - 1]._id) : null,
  };
}

export async function getRejectionStats({ from, to } = {}) {
  const match = {};
  if (from || to) match.createdAt = { ...(from && { $gte: from }), ...(to && { $lte: to }) };

  const [total, byReason, byInstrument, byDay] = await Promise.all([
    RejectedOrder.countDocuments(match),
    RejectedOrder.aggregate([
      { $match: match },
      { $group: { _id: '$reasonCode', count: { $sum: 1 } } },
      { $sort: { count: -1, _id: 1 } },
    ]),
    RejectedOrder.aggregate([
      { $match: match },
      { $group: { _id: '$instrumentId', count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 10 },
    ]),
    RejectedOrder.aggregate([
      { $match: match },
      { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, count: { $sum: 1 } } },
      { $sort: { _id: 1 } },
    ]),
  ]);

  return {
    total,
    byReason: byReason.map((r) => ({ reasonCode: r._id, count: r.count })),
    byInstrument: byInstrument.map((r) => ({ instrumentId: r._id ? String(r._id) : null, count: r.count })),
    byDay: byDay.map((r) => ({ date: r._id, count: r.count })),
  };
}