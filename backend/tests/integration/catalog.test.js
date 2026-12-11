import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { UNIT_STATUS, INSTRUMENT_STATUS } from '../../src/modules/assets/assets.constants.js';
import { connectTestDb, clearDb, disconnectTestDb } from '../helpers/db.js';
import { createUserDirect, tokenFor, bearer } from '../helpers/auth.js';
import { createCategoryDirect, createInstrumentDirect, createUnitsDirect } from '../helpers/catalog.js';

const app = createApp();

beforeAll(connectTestDb);
beforeEach(clearDb);
afterAll(disconnectTestDb);

const get = (path) => request(app).get(`/api/v1${path}`);

describe('public catalog', () => {
  it('lists categories without logging in', async () => {
    await createCategoryDirect({ slug: 'b-cat', name: 'B Category', maxResaleBps: 15000 });
    await createCategoryDirect({ slug: 'a-cat', name: 'A Category' });

    const res = await get('/categories');
    expect(res.status).toBe(200);
    expect(res.body.items.map((c) => c.slug)).toEqual(['a-cat', 'b-cat']);
    expect(res.body.items[1].maxResaleBps).toBe(15000);
  });

  it('shows each instrument with its price cap and supply', async () => {
    const category = await createCategoryDirect({ maxResaleBps: 12000 });
    const instrument = await createInstrumentDirect({ category, faceValuePaise: 200_000 });
    const owner = await createUserDirect();
    await createUnitsDirect(instrument, owner, 3);
    await createUnitsDirect(instrument, owner, 2, UNIT_STATUS.LOCKED_ORDER);

    const res = await get('/instruments');
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0]).toMatchObject({
      code: instrument.code,
      faceValuePaise: 200_000,
      status: 'ACTIVE',
      category: { slug: category.slug },
      pricing: { multiplierBps: 12000, multiplierSource: 'CATEGORY', maxResalePricePaise: 240_000 },
      supply: { totalUnits: 5, listedUnits: 2 },
    });
  });

  it('filters by category, status and search text', async () => {
    const festival = await createCategoryDirect({ slug: 'festival' });
    const sports = await createCategoryDirect({ slug: 'sports' });
    await createInstrumentDirect({ category: festival, name: 'Alpha Pass', code: 'ALPHA-1' });
    await createInstrumentDirect({ category: sports, name: 'Beta Ticket', code: 'BETA-1' });
    await createInstrumentDirect({ category: sports, name: 'Gamma Ticket', code: 'GAMMA-1', status: INSTRUMENT_STATUS.HALTED });

    const names = async (query) => (await get(`/instruments${query}`)).body.items.map((i) => i.name).sort();

    expect(await names('?category=sports')).toEqual(['Beta Ticket', 'Gamma Ticket']);
    expect(await names('?category=nonexistent')).toEqual([]);
    expect(await names('?status=HALTED')).toEqual(['Gamma Ticket']);
    expect(await names('?q=alpha')).toEqual(['Alpha Pass']);
    expect(await names('?q=beta-1')).toEqual(['Beta Ticket']);
  });

  it('treats search text literally, never as a regular expression', async () => {
    await createInstrumentDirect({ name: 'Alpha Pass' });
    expect((await get('/instruments?q=.*')).body.items).toEqual([]);
    expect((await get('/instruments?q=(')).status).toBe(200);
  });

  it('paginates with a cursor and no duplicates', async () => {
    const category = await createCategoryDirect();
    for (let i = 0; i < 5; i += 1) await createInstrumentDirect({ category });

    const seen = [];
    let cursor = null;
    for (let page = 0; page < 3; page += 1) {
      const res = await get(`/instruments?limit=2${cursor ? `&cursor=${cursor}` : ''}`);
      seen.push(...res.body.items.map((i) => i.id));
      cursor = res.body.nextCursor;
    }
    expect(seen).toHaveLength(5);
    expect(new Set(seen).size).toBe(5);
    expect(cursor).toBeNull();
  });

  it('rejects bad query parameters', async () => {
    for (const query of ['?limit=0', '?limit=500', '?status=BROKEN', '?cursor=xyz', '?foo=1']) {
      const res = await get(`/instruments${query}`);
      expect(res.status, query).toBe(400);
    }
  });

  it('returns one instrument, 404 for unknown and 400 for a malformed id', async () => {
    const instrument = await createInstrumentDirect();
    expect((await get(`/instruments/${instrument._id}`)).body.instrument.code).toBe(instrument.code);

    const missing = await get(`/instruments/${'a'.repeat(24)}`);
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('INSTRUMENT_NOT_FOUND');

    expect((await get('/instruments/not-an-id')).status).toBe(400);
  });
});

describe('portfolio', () => {
  it('requires authentication', async () => {
    expect((await get('/portfolio')).status).toBe(401);
    expect((await get('/portfolio/units')).status).toBe(401);
  });

  it('groups my units by instrument and ignores other people’s', async () => {
    const category = await createCategoryDirect({ maxResaleBps: 12000 });
    const passes = await createInstrumentDirect({ category, name: 'A Pass', faceValuePaise: 200_000 });
    const prints = await createInstrumentDirect({ category, name: 'B Print', faceValuePaise: 100_000 });
    const me = await createUserDirect();
    const other = await createUserDirect();

    await createUnitsDirect(passes, me, 3);
    await createUnitsDirect(passes, me, 2, UNIT_STATUS.LOCKED_ORDER);
    await createUnitsDirect(prints, me, 1);
    await createUnitsDirect(passes, other, 7);

    const res = await get('/portfolio').set(bearer(tokenFor(me)));
    expect(res.status).toBe(200);
    expect(res.body.holdings).toHaveLength(2);
    expect(res.body.holdings[0]).toMatchObject({
      instrument: { name: 'A Pass', maxResalePricePaise: 240_000 },
      ownedUnits: 3,
      listedUnits: 2,
      totalUnits: 5,
      faceValueTotalPaise: 1_000_000,
    });
    expect(res.body.holdings[1]).toMatchObject({ ownedUnits: 1, totalUnits: 1, faceValueTotalPaise: 100_000 });
    expect(res.body.totals).toEqual({ totalUnits: 6, faceValueTotalPaise: 1_100_000 });
  });

  it('lists my units with filters and pagination', async () => {
    const instrument = await createInstrumentDirect();
    const me = await createUserDirect();
    const other = await createUserDirect();
    await createUnitsDirect(instrument, me, 3);
    await createUnitsDirect(instrument, me, 1, UNIT_STATUS.LOCKED_ORDER);
    await createUnitsDirect(instrument, other, 4);
    const headers = bearer(tokenFor(me));

    const all = await get('/portfolio/units').set(headers);
    expect(all.body.items).toHaveLength(4);

    const locked = await get('/portfolio/units?status=LOCKED_ORDER').set(headers);
    expect(locked.body.items).toHaveLength(1);

    const page1 = await get('/portfolio/units?limit=3').set(headers);
    expect(page1.body.items).toHaveLength(3);
    const page2 = await get(`/portfolio/units?limit=3&cursor=${page1.body.nextCursor}`).set(headers);
    expect(page2.body.items).toHaveLength(1);
    expect(page2.body.nextCursor).toBeNull();
  });
});