import { Trade } from '../orders/trade.model.js';
import { Instrument } from '../assets/instrument.model.js';

/** Traded volume from REAL trades. Simulated trades never count. */
export async function getVolumeStats({ from, to } = {}) {
  const match = { source: 'REAL' };
  if (from || to) match.executedAt = { ...(from && { $gte: from }), ...(to && { $lte: to }) };

  const sums = {
    trades: { $sum: 1 },
    units: { $sum: '$quantity' },
    valuePaise: { $sum: { $multiply: ['$pricePaise', '$quantity'] } },
  };

  const [totals, byDay, byInstrument] = await Promise.all([
    Trade.aggregate([{ $match: match }, { $group: { _id: null, ...sums } }]),
    Trade.aggregate([
      { $match: match },
      { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$executedAt' } }, ...sums } },
      { $sort: { _id: 1 } },
    ]),
    Trade.aggregate([
      { $match: match },
      { $group: { _id: '$instrumentId', ...sums } },
      { $sort: { valuePaise: -1 } },
      { $limit: 10 },
    ]),
  ]);

  const instruments = await Instrument.find({ _id: { $in: byInstrument.map((row) => row._id) } })
    .select('code name')
    .lean();
  const byId = new Map(instruments.map((i) => [String(i._id), i]));

  const clean = ({ trades, units, valuePaise }) => ({ trades, units, valuePaise });
  return {
    basis: 'REAL_TRADES',
    totals: totals[0] ? clean(totals[0]) : { trades: 0, units: 0, valuePaise: 0 },
    byDay: byDay.map((row) => ({ date: row._id, ...clean(row) })),
    byInstrument: byInstrument.map((row) => ({
      instrumentId: String(row._id),
      code: byId.get(String(row._id))?.code ?? null,
      name: byId.get(String(row._id))?.name ?? null,
      ...clean(row),
    })),
  };
}