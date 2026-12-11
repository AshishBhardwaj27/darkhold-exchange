import { Category } from './category.model.js';
import { Instrument } from './instrument.model.js';
import { AssetUnit } from './assetUnit.model.js';
import { UNIT_STATUS, INSTRUMENT_STATUS, DEFAULT_TICK_SIZE_PAISE } from './assets.constants.js';
import { computePricing } from './pricing.js';
import { AppError } from '../../utils/AppError.js';
import { runInTransaction } from '../../utils/transaction.js';
import { recordAudit } from '../audit/audit.service.js';

// Escape user text so it is matched literally, never interpreted as a regex.
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const pick = (object, keys) => Object.fromEntries(keys.map((key) => [key, object[key] ?? null]));

// ---------- serialisation ----------

export function toPublicCategory(category) {
  return {
    id: String(category._id),
    slug: category.slug,
    name: category.name,
    description: category.description ?? '',
    maxResaleBps: category.maxResaleBps,
    isSeed: Boolean(category.isSeed),
  };
}

export function toPublicInstrument(instrument, category, supply) {
  const pricing = computePricing({ instrument, category });
  return {
    id: String(instrument._id),
    code: instrument.code,
    name: instrument.name,
    description: instrument.description ?? '',
    category: { id: String(category._id), slug: category.slug, name: category.name },
    faceValuePaise: instrument.faceValuePaise,
    tickSizePaise: instrument.tickSizePaise,
    status: instrument.status,
    isSeed: Boolean(instrument.isSeed),
    pricing: {
      multiplierBps: pricing.multiplierBps,
      multiplierSource: pricing.multiplierSource,
      minPricePaise: pricing.minPricePaise,
      maxResalePricePaise: pricing.maxResalePricePaise,
    },
    // listedUnits = units currently held by an open sell order or auction
    supply: supply ?? { totalUnits: 0, listedUnits: 0 },
    createdAt: instrument.createdAt,
  };
}

// ---------- lookups shared with other services ----------

export async function loadCategoryMap(categoryIds) {
  const unique = [...new Set(categoryIds.map(String))];
  const categories = await Category.find({ _id: { $in: unique } }).lean();
  return new Map(categories.map((category) => [String(category._id), category]));
}

async function loadSupply(instrumentIds) {
  const supply = new Map();
  if (instrumentIds.length === 0) return supply;

  const rows = await AssetUnit.aggregate([
    { $match: { instrumentId: { $in: instrumentIds } } },
    { $group: { _id: { instrumentId: '$instrumentId', status: '$status' }, count: { $sum: 1 } } },
  ]);
  for (const row of rows) {
    const key = String(row._id.instrumentId);
    const entry = supply.get(key) ?? { totalUnits: 0, listedUnits: 0 };
    entry.totalUnits += row.count;
    if (row._id.status !== UNIT_STATUS.OWNED) entry.listedUnits += row.count;
    supply.set(key, entry);
  }
  return supply;
}

/** For the order pipeline (M5): instrument + category + pricing, optionally inside a transaction. */
export async function getPricingContext(instrumentId, session) {
  const query = Instrument.findById(instrumentId);
  if (session) query.session(session);
  const instrument = await query.lean();
  if (!instrument) throw AppError.notFound('Instrument not found', 'INSTRUMENT_NOT_FOUND');

  const categoryQuery = Category.findById(instrument.categoryId);
  if (session) categoryQuery.session(session);
  const category = await categoryQuery.lean();

  return { instrument, category, pricing: computePricing({ instrument, category }) };
}

// ---------- categories ----------

export async function listCategories() {
  const categories = await Category.find().sort({ name: 1 }).lean();
  return categories.map(toPublicCategory);
}

export async function createCategory(data, actor) {
  try {
    return await runInTransaction(async (session) => {
      const [category] = await Category.create([{ ...data, isSeed: false }], { session });
      await recordAudit(
        {
          actorId: actor.id,
          action: 'CATEGORY_CREATED',
          entityType: 'Category',
          entityId: category._id,
          meta: { slug: category.slug, maxResaleBps: category.maxResaleBps },
          ...actor.context,
        },
        session
      );
      return toPublicCategory(category);
    });
  } catch (err) {
    if (err?.code === 11000) {
      throw AppError.conflict('A category with this slug already exists', 'CATEGORY_SLUG_TAKEN');
    }
    throw err;
  }
}

export async function updateCategory(id, patch, actor) {
  return runInTransaction(async (session) => {
    const before = await Category.findById(id).session(session).lean();
    if (!before) throw AppError.notFound('Category not found', 'CATEGORY_NOT_FOUND');

    await Category.updateOne({ _id: id }, { $set: patch }, { session, runValidators: true });
    const after = await Category.findById(id).session(session).lean();

    const keys = Object.keys(patch);
    await recordAudit(
      {
        actorId: actor.id,
        action: 'CATEGORY_UPDATED',
        entityType: 'Category',
        entityId: id,
        meta: { before: pick(before, keys), after: pick(after, keys) },
        ...actor.context,
      },
      session
    );
    return toPublicCategory(after);
  });
}

// ---------- instruments ----------

export async function getInstrument(id) {
  const instrument = await Instrument.findById(id).lean();
  if (!instrument) throw AppError.notFound('Instrument not found', 'INSTRUMENT_NOT_FOUND');
  const [categories, supply] = await Promise.all([
    loadCategoryMap([instrument.categoryId]),
    loadSupply([instrument._id]),
  ]);
  return toPublicInstrument(instrument, categories.get(String(instrument.categoryId)), supply.get(String(instrument._id)));
}

export async function listInstruments({ q, category, status, limit, cursor }) {
  const filter = {};
  if (status) filter.status = status;
  if (q) {
    const pattern = new RegExp(escapeRegExp(q), 'i');
    filter.$or = [{ name: pattern }, { code: pattern }];
  }
  if (category) {
    const found = await Category.findOne({ slug: category }).select('_id').lean();
    if (!found) return { items: [], nextCursor: null };
    filter.categoryId = found._id;
  }
  if (cursor) filter._id = { $lt: cursor };

  const rows = await Instrument.find(filter).sort({ _id: -1 }).limit(limit + 1).lean();
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;

  const [categories, supply] = await Promise.all([
    loadCategoryMap(page.map((i) => i.categoryId)),
    loadSupply(page.map((i) => i._id)),
  ]);

  return {
    items: page.map((i) =>
      toPublicInstrument(i, categories.get(String(i.categoryId)), supply.get(String(i._id)))
    ),
    nextCursor: hasMore ? String(page[page.length - 1]._id) : null,
  };
}

export async function createInstrument(data, actor) {
  try {
    const id = await runInTransaction(async (session) => {
      const category = await Category.findById(data.categoryId).session(session).lean();
      if (!category) throw AppError.notFound('Category not found', 'CATEGORY_NOT_FOUND');

      const [instrument] = await Instrument.create(
        [{ ...data, tickSizePaise: data.tickSizePaise ?? DEFAULT_TICK_SIZE_PAISE, isSeed: false }],
        { session }
      );
      await recordAudit(
        {
          actorId: actor.id,
          action: 'INSTRUMENT_CREATED',
          entityType: 'Instrument',
          entityId: instrument._id,
          meta: { code: instrument.code, faceValuePaise: instrument.faceValuePaise },
          ...actor.context,
        },
        session
      );
      return instrument._id;
    });
    return getInstrument(id);
  } catch (err) {
    if (err?.code === 11000) {
      throw AppError.conflict('An instrument with this code already exists', 'INSTRUMENT_CODE_TAKEN');
    }
    throw err;
  }
}

export async function updateInstrument(id, patch, actor) {
  await runInTransaction(async (session) => {
    const before = await Instrument.findById(id).session(session).lean();
    if (!before) throw AppError.notFound('Instrument not found', 'INSTRUMENT_NOT_FOUND');

    await Instrument.updateOne({ _id: id }, { $set: patch }, { session, runValidators: true });
    const after = await Instrument.findById(id).session(session).lean();

    const keys = Object.keys(patch);
    await recordAudit(
      {
        actorId: actor.id,
        action: 'INSTRUMENT_UPDATED',
        entityType: 'Instrument',
        entityId: id,
        meta: { before: pick(before, keys), after: pick(after, keys) },
        ...actor.context,
      },
      session
    );
  });
  return getInstrument(id);
}

export async function setInstrumentStatus(id, status, actor) {
  await runInTransaction(async (session) => {
    const before = await Instrument.findById(id).select('status').session(session).lean();
    if (!before) throw AppError.notFound('Instrument not found', 'INSTRUMENT_NOT_FOUND');

    await Instrument.updateOne({ _id: id }, { $set: { status } }, { session });
    await recordAudit(
      {
        actorId: actor.id,
        action: status === INSTRUMENT_STATUS.HALTED ? 'MARKET_HALTED' : 'MARKET_RESUMED',
        entityType: 'Instrument',
        entityId: id,
        meta: { from: before.status, to: status },
        ...actor.context,
      },
      session
    );
  });
  return getInstrument(id);
}