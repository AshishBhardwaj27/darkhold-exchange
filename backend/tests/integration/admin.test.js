import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { ROLE, USER_STATUS } from '../../src/modules/users/user.constants.js';
import { AssetUnit } from '../../src/modules/assets/assetUnit.model.js';
import { Instrument } from '../../src/modules/assets/instrument.model.js';
import { AuditLog } from '../../src/modules/audit/audit.model.js';
import { Wallet } from '../../src/modules/wallet/wallet.model.js';
import { recordRejectedOrder } from '../../src/modules/analytics/analytics.service.js';
import { connectTestDb, clearDb, disconnectTestDb } from '../helpers/db.js';
import { createUserDirect, tokenFor, bearer } from '../helpers/auth.js';
import { createCategoryDirect, createInstrumentDirect } from '../helpers/catalog.js';
import { fundUser } from '../helpers/wallet.js';

const app = createApp();

beforeAll(connectTestDb);
beforeEach(clearDb);
afterAll(disconnectTestDb);

const call = (method, path, headers, body, extra = {}) => {
  let req = request(app)[method](`/api/v1${path}`).set(headers).set(extra);
  if (body !== undefined) req = req.send(body);
  return req;
};

async function adminAuth() {
  const admin = await createUserDirect({ role: ROLE.ADMIN });
  return { admin, headers: bearer(tokenFor(admin)) };
}
async function userAuth() {
  const user = await createUserDirect();
  return { user, headers: bearer(tokenFor(user)) };
}
const fieldsOf = (res) => res.body.error.details.map((d) => d.field);

describe('access control', () => {
  const routes = [
    ['get', '/admin/users'],
    ['get', '/admin/audit-logs'],
    ['get', '/admin/ledger/integrity'],
    ['get', '/admin/rejected-orders'],
    ['get', '/analytics/rejections'],
    ['post', '/admin/categories'],
    ['post', '/admin/instruments'],
  ];

  it.each(routes)('%s %s needs a login and the ADMIN role', async (method, path) => {
    expect((await call(method, path, {}, method === 'post' ? {} : undefined)).status).toBe(401);

    const { headers } = await userAuth();
    const res = await call(method, path, headers, method === 'post' ? {} : undefined);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });
});

describe('categories', () => {
  it('creates a category (default 1.20x) and writes an audit log', async () => {
    const { headers } = await adminAuth();
    const res = await call('post', '/admin/categories', headers, { slug: 'Test-Cat', name: 'Test Cat' });

    expect(res.status).toBe(201);
    expect(res.body.category).toMatchObject({ slug: 'test-cat', maxResaleBps: 12000, isSeed: false });
    expect(await AuditLog.countDocuments({ action: 'CATEGORY_CREATED' })).toBe(1);
  });

  it('rejects a duplicate slug', async () => {
    const { headers } = await adminAuth();
    await call('post', '/admin/categories', headers, { slug: 'dup', name: 'Dup' });
    const res = await call('post', '/admin/categories', headers, { slug: 'dup', name: 'Dup again' });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CATEGORY_SLUG_TAKEN');
  });

  it.each([
    ['below 1.00x', { maxResaleBps: 9999 }],
    ['above 5.00x', { maxResaleBps: 50001 }],
    ['fractional', { maxResaleBps: 12000.5 }],
    ['a string', { maxResaleBps: '12000' }],
    ['an unknown field', { isSeed: true }],
  ])('rejects a multiplier that is %s', async (_name, extra) => {
    const { headers } = await adminAuth();
    const res = await call('post', '/admin/categories', headers, { slug: 'x-cat', name: 'X Cat', ...extra });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('changing the multiplier changes the price cap immediately and is audited with before/after', async () => {
    const { headers } = await adminAuth();
    const category = await createCategoryDirect({ maxResaleBps: 12000 });
    const instrument = await createInstrumentDirect({ category, faceValuePaise: 200_000 });
    const cap = async () =>
      (await request(app).get(`/api/v1/instruments/${instrument._id}`)).body.instrument.pricing.maxResalePricePaise;

    expect(await cap()).toBe(240_000);

    const res = await call('patch', `/admin/categories/${category._id}`, headers, { maxResaleBps: 15000 });
    expect(res.status).toBe(200);
    expect(await cap()).toBe(300_000);

    const audit = await AuditLog.findOne({ action: 'CATEGORY_UPDATED' }).lean();
    expect(audit.meta).toEqual({ before: { maxResaleBps: 12000 }, after: { maxResaleBps: 15000 } });
  });

  it('refuses to edit the slug, empty bodies and unknown categories', async () => {
    const { headers } = await adminAuth();
    const category = await createCategoryDirect();

    expect((await call('patch', `/admin/categories/${category._id}`, headers, { slug: 'new' })).status).toBe(400);
    expect((await call('patch', `/admin/categories/${category._id}`, headers, {})).status).toBe(400);
    const missing = await call('patch', `/admin/categories/${'a'.repeat(24)}`, headers, { name: 'Zed' });
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('CATEGORY_NOT_FOUND');
  });
});

describe('instruments', () => {
  const body = (categoryId, extra = {}) => ({
    code: 'test-pass',
    name: 'Test Pass',
    categoryId: String(categoryId),
    faceValuePaise: 200_000,
    ...extra,
  });

  it('creates an instrument whose cap comes from its category', async () => {
    const { headers } = await adminAuth();
    const category = await createCategoryDirect({ maxResaleBps: 12000 });
    const res = await call('post', '/admin/instruments', headers, body(category._id));

    expect(res.status).toBe(201);
    expect(res.body.instrument).toMatchObject({
      code: 'TEST-PASS', // uppercased
      status: 'ACTIVE',
      tickSizePaise: 100,
      isSeed: false,
      pricing: { multiplierSource: 'CATEGORY', maxResalePricePaise: 240_000 },
      supply: { totalUnits: 0, listedUnits: 0 },
    });
    expect(await AuditLog.countDocuments({ action: 'INSTRUMENT_CREATED' })).toBe(1);
  });

  it('supports a per-instrument override and clearing it again', async () => {
    const { headers } = await adminAuth();
    const category = await createCategoryDirect({ maxResaleBps: 12000 });
    const created = await call('post', '/admin/instruments', headers, body(category._id, { maxResaleBpsOverride: 20000 }));

    expect(created.body.instrument.pricing).toMatchObject({ multiplierSource: 'INSTRUMENT', maxResalePricePaise: 400_000 });

    const cleared = await call('patch', `/admin/instruments/${created.body.instrument.id}`, headers, {
      maxResaleBpsOverride: null,
    });
    expect(cleared.body.instrument.pricing).toMatchObject({ multiplierSource: 'CATEGORY', maxResalePricePaise: 240_000 });
  });

  it('rejects invalid input', async () => {
    const { headers } = await adminAuth();
    const category = await createCategoryDirect();

    const offTick = await call('post', '/admin/instruments', headers, body(category._id, { faceValuePaise: 150, tickSizePaise: 100 }));
    expect(offTick.status).toBe(400);
    expect(fieldsOf(offTick)).toContain('faceValuePaise');

    const badCode = await call('post', '/admin/instruments', headers, body(category._id, { code: 'bad code!' }));
    expect(badCode.status).toBe(400);

    const noCategory = await call('post', '/admin/instruments', headers, body('a'.repeat(24)));
    expect(noCategory.status).toBe(404);
    expect(noCategory.body.error.code).toBe('CATEGORY_NOT_FOUND');
  });

  it('rejects a duplicate code', async () => {
    const { headers } = await adminAuth();
    const category = await createCategoryDirect();
    await call('post', '/admin/instruments', headers, body(category._id));
    const res = await call('post', '/admin/instruments', headers, body(category._id));

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INSTRUMENT_CODE_TAKEN');
  });

  it('edits only name, description and override; face value and code are locked', async () => {
    const { headers } = await adminAuth();
    const instrument = await createInstrumentDirect();
    const path = `/admin/instruments/${instrument._id}`;

    const ok = await call('patch', path, headers, { name: 'Renamed Pass', description: 'New text' });
    expect(ok.status).toBe(200);
    expect(ok.body.instrument).toMatchObject({ name: 'Renamed Pass', description: 'New text' });

    for (const locked of [{ faceValuePaise: 1 }, { code: 'NEWCODE' }, { categoryId: 'a'.repeat(24) }, { tickSizePaise: 1 }]) {
      expect((await call('patch', path, headers, locked)).status).toBe(400);
    }
    expect((await Instrument.findById(instrument._id)).faceValuePaise).toBe(200_000);
  });

  it('halts and resumes a market, with audit logs', async () => {
    const { headers } = await adminAuth();
    const instrument = await createInstrumentDirect();

    const halted = await call('post', `/admin/markets/${instrument._id}/halt`, headers);
    expect(halted.body.instrument.status).toBe('HALTED');
    expect((await request(app).get(`/api/v1/instruments/${instrument._id}`)).body.instrument.status).toBe('HALTED');

    const resumed = await call('post', `/admin/markets/${instrument._id}/resume`, headers);
    expect(resumed.body.instrument.status).toBe('ACTIVE');

    expect(await AuditLog.countDocuments({ action: 'MARKET_HALTED' })).toBe(1);
    expect(await AuditLog.countDocuments({ action: 'MARKET_RESUMED' })).toBe(1);
    expect((await call('post', `/admin/markets/${'a'.repeat(24)}/halt`, headers)).status).toBe(404);
  });
});

describe('granting units', () => {
  const grant = (headers, instrumentId, userId, quantity, key = randomUUID()) =>
    call('post', `/admin/instruments/${instrumentId}/grant-units`, headers, { userId: String(userId), quantity }, {
      'Idempotency-Key': key,
    });

  it('requires an Idempotency-Key', async () => {
    const { headers } = await adminAuth();
    const instrument = await createInstrumentDirect();
    const user = await createUserDirect();

    const res = await call('post', `/admin/instruments/${instrument._id}/grant-units`, headers, {
      userId: String(user._id),
      quantity: 1,
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
  });

  it('mints consecutive, unique serial numbers owned by the chosen user', async () => {
    const { headers } = await adminAuth();
    const instrument = await createInstrumentDirect({ code: 'GRANT-ME' });
    const user = await createUserDirect();

    const first = await grant(headers, instrument._id, user._id, 3);
    expect(first.status).toBe(201);
    expect(first.body.grant).toMatchObject({ quantity: 3, firstSerial: 'GRANT-ME-000001', lastSerial: 'GRANT-ME-000003' });

    const second = await grant(headers, instrument._id, user._id, 2);
    expect(second.body.grant).toMatchObject({ firstSerial: 'GRANT-ME-000004', lastSerial: 'GRANT-ME-000005' });

    const units = await AssetUnit.find({ instrumentId: instrument._id }).lean();
    expect(units).toHaveLength(5);
    expect(units.every((u) => String(u.ownerId) === String(user._id) && u.status === 'OWNED')).toBe(true);
    expect(await AuditLog.countDocuments({ action: 'UNITS_GRANTED' })).toBe(2);
  });

  it('a retried request (same key) mints only once', async () => {
    const { headers } = await adminAuth();
    const instrument = await createInstrumentDirect();
    const user = await createUserDirect();
    const key = randomUUID();

    const first = await grant(headers, instrument._id, user._id, 4, key);
    const retry = await grant(headers, instrument._id, user._id, 4, key);

    expect(retry.status).toBe(201);
    expect(retry.headers['idempotent-replayed']).toBe('true');
    expect(retry.body).toEqual(first.body);
    expect(await AssetUnit.countDocuments({ instrumentId: instrument._id })).toBe(4);
  });

  it('concurrent grants never collide or skip a serial number', async () => {
    const { headers } = await adminAuth();
    const instrument = await createInstrumentDirect({ code: 'RACE' });
    const user = await createUserDirect();

    const results = await Promise.all(
      Array.from({ length: 5 }, () => grant(headers, instrument._id, user._id, 10))
    );
    expect(results.every((r) => r.status === 201)).toBe(true);

    const serials = await AssetUnit.distinct('serialNumber', { instrumentId: instrument._id });
    expect(serials).toHaveLength(50);
    expect((await Instrument.findById(instrument._id)).serialCounter).toBe(50);
    expect(serials).toContain('RACE-000001');
    expect(serials).toContain('RACE-000050');
  }, 60_000);

  it('rejects unknown targets and bad quantities', async () => {
    const { headers } = await adminAuth();
    const instrument = await createInstrumentDirect();
    const user = await createUserDirect();

    expect((await grant(headers, 'a'.repeat(24), user._id, 1)).status).toBe(404);
    const noUser = await grant(headers, instrument._id, 'b'.repeat(24), 1);
    expect(noUser.status).toBe(404);
    expect(noUser.body.error.code).toBe('USER_NOT_FOUND');

    for (const quantity of [0, 1001, -1, 2.5, '3']) {
      expect((await grant(headers, instrument._id, user._id, quantity)).status, String(quantity)).toBe(400);
    }
    expect(await AssetUnit.countDocuments()).toBe(0);
  });
});

describe('user management', () => {
  it('lists users with filters, and search text is literal', async () => {
    const { headers } = await adminAuth();
    await createUserDirect({ username: 'findable_one', fullName: 'Fiona Findable' });
    await createUserDirect({ username: 'someone_else' });

    const byText = await call('get', '/admin/users?q=findable', headers);
    expect(byText.body.items.map((u) => u.username)).toEqual(['findable_one']);
    expect(byText.body.items[0]).toHaveProperty('status', 'ACTIVE');
    expect(byText.body.items[0]).not.toHaveProperty('passwordHash');

    expect((await call('get', '/admin/users?role=ADMIN', headers)).body.items).toHaveLength(1);
    expect((await call('get', '/admin/users?q=.*', headers)).body.items).toEqual([]);
  });

  it('suspending a user ends their session; reactivating restores access to log in', async () => {
    const { headers } = await adminAuth();
    const { user, headers: userHeaders } = await userAuth();

    expect((await call('get', '/auth/me', userHeaders)).status).toBe(200);

    const suspended = await call('patch', `/admin/users/${user._id}/status`, headers, { status: USER_STATUS.SUSPENDED });
    expect(suspended.body.user.status).toBe('SUSPENDED');

    const afterwards = await call('get', '/auth/me', userHeaders);
    expect(afterwards.status).toBe(401);
    expect(afterwards.body.error.code).toBe('SESSION_REVOKED');

    const restored = await call('patch', `/admin/users/${user._id}/status`, headers, { status: USER_STATUS.ACTIVE });
    expect(restored.body.user.status).toBe('ACTIVE');
    expect(await AuditLog.countDocuments({ action: 'USER_STATUS_CHANGED' })).toBe(2);
  });

  it('an admin cannot change their own status; unknown users and bad statuses are rejected', async () => {
    const { admin, headers } = await adminAuth();

    const self = await call('patch', `/admin/users/${admin._id}/status`, headers, { status: 'SUSPENDED' });
    expect(self.status).toBe(422);
    expect(self.body.error.code).toBe('CANNOT_MODIFY_SELF');

    expect((await call('patch', `/admin/users/${'a'.repeat(24)}/status`, headers, { status: 'SUSPENDED' })).status).toBe(404);
    const other = await createUserDirect();
    expect((await call('patch', `/admin/users/${other._id}/status`, headers, { status: 'BANNED' })).status).toBe(400);
  });
});

describe('audit logs, integrity and rejected orders', () => {
  it('lists audit logs newest first with filters and pagination', async () => {
    const { headers } = await adminAuth();
    await call('post', '/admin/categories', headers, { slug: 'one', name: 'One' });
    await call('post', '/admin/categories', headers, { slug: 'two', name: 'Two' });

    const filtered = await call('get', '/admin/audit-logs?action=CATEGORY_CREATED', headers);
    expect(filtered.body.items).toHaveLength(2);
    expect(filtered.body.items[0].meta.slug).toBe('two');

    const page1 = await call('get', '/admin/audit-logs?limit=1', headers);
    expect(page1.body.items).toHaveLength(1);
    expect(page1.body.nextCursor).toBeTruthy();
  });

  it('reports ledger integrity, and notices tampering', async () => {
    const { headers } = await adminAuth();
    const user = await createUserDirect();
    await fundUser(String(user._id), 50_000);

    const healthy = await call('get', '/admin/ledger/integrity', headers);
    expect(healthy.status).toBe(200);
    expect(healthy.body.ok).toBe(true);
    expect(healthy.body.stats.ledgerTransactions).toBe(1);

    await Wallet.collection.updateOne({ userId: user._id }, { $inc: { availablePaise: 7 } });
    const broken = await call('get', '/admin/ledger/integrity', headers);
    expect(broken.status).toBe(200);
    expect(broken.body.ok).toBe(false);
    expect(broken.body.problems.length).toBeGreaterThan(0);
  });

  it('lists recorded rejected orders with a reason filter', async () => {
    const { headers } = await adminAuth();
    await recordRejectedOrder({ reasonCode: 'PRICE_ABOVE_COLLAR', message: 'too high', side: 'SELL', type: 'LIMIT', pricePaise: 999_900, quantity: 1 });
    await recordRejectedOrder({ reasonCode: 'INSUFFICIENT_FUNDS', message: 'no money' });

    const all = await call('get', '/admin/rejected-orders', headers);
    expect(all.body.items).toHaveLength(2);

    const filtered = await call('get', '/admin/rejected-orders?reasonCode=PRICE_ABOVE_COLLAR', headers);
    expect(filtered.body.items).toHaveLength(1);
    expect(filtered.body.items[0]).toMatchObject({ pricePaise: 999_900, side: 'SELL' });
  });
});