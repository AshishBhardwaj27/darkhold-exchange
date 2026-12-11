import mongoose from 'mongoose';
import { AssetUnit } from './assetUnit.model.js';
import { Instrument } from './instrument.model.js';
import { UNIT_STATUS } from './assets.constants.js';
import { loadCategoryMap } from './catalog.service.js';
import { computePricing } from './pricing.js';
import { User } from '../users/user.model.js';
import { AppError } from '../../utils/AppError.js';
import { mulPaise } from '../../utils/money.js';
import { runIdempotent } from '../idempotency/idempotency.service.js';
import { recordAudit } from '../audit/audit.service.js';

const serialOf = (code, n) => `${code}-${String(n).padStart(6, '0')}`;

/**
 * Creates `quantity` new units owned by `userId`. Must run inside a transaction.
 * Serial numbers come from a counter on the instrument. Two concurrent grants both
 * update that document, so one is retried: serials never collide and never skip.
 */
export async function grantUnitsInSession(
  { instrumentId, userId, quantity, actorId = null, context = {}, isSeed = false },
  session
) {
  const instrument = await Instrument.findById(instrumentId).select('code').session(session).lean();
  if (!instrument) throw AppError.notFound('Instrument not found', 'INSTRUMENT_NOT_FOUND');

  const user = await User.findById(userId).select('_id').session(session).lean();
  if (!user) throw AppError.notFound('User not found', 'USER_NOT_FOUND');

  await Instrument.updateOne({ _id: instrumentId }, { $inc: { serialCounter: quantity } }, { session });
  const { serialCounter } = await Instrument.findById(instrumentId)
    .select('serialCounter')
    .session(session)
    .lean();

  const firstNumber = serialCounter - quantity + 1;
  await AssetUnit.insertMany(
    Array.from({ length: quantity }, (_, i) => ({
      instrumentId,
      serialNumber: serialOf(instrument.code, firstNumber + i),
      ownerId: userId,
      isSeed,
    })),
    { session }
  );

  const grant = {
    instrumentId: String(instrumentId),
    userId: String(userId),
    quantity,
    firstSerial: serialOf(instrument.code, firstNumber),
    lastSerial: serialOf(instrument.code, serialCounter),
  };
  await recordAudit(
    {
      actorId,
      action: 'UNITS_GRANTED',
      entityType: 'Instrument',
      entityId: instrumentId,
      meta: grant,
      ...context,
    },
    session
  );
  return grant;
}

/** Admin "mint units" with idempotency, so a retried request cannot mint twice. */
export function grantUnits({ instrumentId, userId, quantity, actor, idempotency }) {
  return runIdempotent({ userId: actor.id, ...idempotency }, async (session) => {
    const grant = await grantUnitsInSession(
      { instrumentId, userId, quantity, actorId: actor.id, context: actor.context },
      session
    );
    return { status: 201, body: { grant } };
  });
}

export async function listMyUnits(userId, { instrumentId, status, limit, cursor }) {
  const filter = { ownerId: userId };
  if (instrumentId) filter.instrumentId = instrumentId;
  if (status) filter.status = status;
  if (cursor) filter._id = { $lt: cursor };

  const rows = await AssetUnit.find(filter).sort({ _id: -1 }).limit(limit + 1).lean();
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;

  const ids = [...new Set(page.map((unit) => String(unit.instrumentId)))];
  const instruments = await Instrument.find({ _id: { $in: ids } }).select('code name').lean();
  const byId = new Map(instruments.map((i) => [String(i._id), i]));

  return {
    items: page.map((unit) => {
      const instrument = byId.get(String(unit.instrumentId));
      return {
        id: String(unit._id),
        serialNumber: unit.serialNumber,
        status: unit.status,
        instrument: { id: String(unit.instrumentId), code: instrument?.code, name: instrument?.name },
        isSeed: Boolean(unit.isSeed),
        updatedAt: unit.updatedAt,
      };
    }),
    nextCursor: hasMore ? String(page[page.length - 1]._id) : null,
  };
}

/** What the user holds, grouped by instrument. */
export async function getPortfolio(userId) {
  const rows = await AssetUnit.aggregate([
    { $match: { ownerId: new mongoose.Types.ObjectId(userId) } },
    { $group: { _id: { instrumentId: '$instrumentId', status: '$status' }, count: { $sum: 1 } } },
  ]);

  const counts = new Map();
  for (const row of rows) {
    const key = String(row._id.instrumentId);
    const entry = counts.get(key) ?? { ownedUnits: 0, listedUnits: 0 };
    if (row._id.status === UNIT_STATUS.OWNED) entry.ownedUnits += row.count;
    else entry.listedUnits += row.count;
    counts.set(key, entry);
  }

  const instruments = await Instrument.find({ _id: { $in: [...counts.keys()] } }).lean();
  const categories = await loadCategoryMap(instruments.map((i) => i.categoryId));

  const holdings = instruments
    .map((instrument) => {
      const { ownedUnits, listedUnits } = counts.get(String(instrument._id));
      const pricing = computePricing({ instrument, category: categories.get(String(instrument.categoryId)) });
      const totalUnits = ownedUnits + listedUnits;
      return {
        instrument: {
          id: String(instrument._id),
          code: instrument.code,
          name: instrument.name,
          status: instrument.status,
          faceValuePaise: instrument.faceValuePaise,
          maxResalePricePaise: pricing.maxResalePricePaise,
        },
        ownedUnits,
        listedUnits,
        totalUnits,
        faceValueTotalPaise: mulPaise(instrument.faceValuePaise, totalUnits),
      };
    })
    .sort((a, b) => a.instrument.name.localeCompare(b.instrument.name));

  return {
    holdings,
    totals: {
      totalUnits: holdings.reduce((sum, h) => sum + h.totalUnits, 0),
      faceValueTotalPaise: holdings.reduce((sum, h) => sum + h.faceValueTotalPaise, 0),
    },
  };
}