import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { ROLE } from '../../src/modules/users/user.constants.js';
import { RejectedOrder } from '../../src/modules/analytics/rejectedOrder.model.js';
import { recordRejectedOrder } from '../../src/modules/analytics/analytics.service.js';
import { connectTestDb, clearDb, disconnectTestDb } from '../helpers/db.js';
import { createUserDirect, tokenFor, bearer } from '../helpers/auth.js';
import { createInstrumentDirect } from '../helpers/catalog.js';

const app = createApp();

beforeAll(connectTestDb);
beforeEach(clearDb);
afterAll(disconnectTestDb);

const adminHeaders = async () => bearer(tokenFor(await createUserDirect({ role: ROLE.ADMIN })));
const stats = async (headers, query = '') => request(app).get(`/api/v1/analytics/rejections${query}`).set(headers);

describe('rejected-order analytics', () => {
  it('counts rejections by reason, instrument and day', async () => {
    const headers = await adminHeaders();
    const a = await createInstrumentDirect();
    const b = await createInstrumentDirect();

    await recordRejectedOrder({ reasonCode: 'PRICE_ABOVE_COLLAR', instrumentId: a._id });
    await recordRejectedOrder({ reasonCode: 'PRICE_ABOVE_COLLAR', instrumentId: a._id });
    await recordRejectedOrder({ reasonCode: 'PRICE_ABOVE_COLLAR', instrumentId: b._id });
    await recordRejectedOrder({ reasonCode: 'INSUFFICIENT_FUNDS', instrumentId: b._id });

    const res = await stats(headers);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(4);
    expect(res.body.byReason).toEqual([
      { reasonCode: 'PRICE_ABOVE_COLLAR', count: 3 },
      { reasonCode: 'INSUFFICIENT_FUNDS', count: 1 },
    ]);
    expect(res.body.byInstrument).toEqual([
      { instrumentId: String(a._id), count: 2 }, // a: 2, b: 2 (tie order not guaranteed)
      { instrumentId: String(b._id), count: 2 },
    ].sort((x, y) => res.body.byInstrument.findIndex((i) => i.instrumentId === x.instrumentId) -
      res.body.byInstrument.findIndex((i) => i.instrumentId === y.instrumentId)));
    expect(res.body.byDay).toHaveLength(1);
    expect(res.body.byDay[0].count).toBe(4);
  });

  it('filters by date range', async () => {
    const headers = await adminHeaders();
    await recordRejectedOrder({ reasonCode: 'OLD' });
    await RejectedOrder.collection.updateOne({ reasonCode: 'OLD' }, { $set: { createdAt: new Date('2020-01-01T00:00:00Z') } });
    await recordRejectedOrder({ reasonCode: 'NEW' });

    const recent = await stats(headers, '?from=2024-01-01');
    expect(recent.body.total).toBe(1);
    expect(recent.body.byReason[0].reasonCode).toBe('NEW');

    const old = await stats(headers, '?to=2021-01-01');
    expect(old.body.total).toBe(1);
    expect(old.body.byReason[0].reasonCode).toBe('OLD');
  });

  it('rejects bad dates and unknown parameters', async () => {
    const headers = await adminHeaders();
    expect((await stats(headers, '?from=not-a-date')).status).toBe(400);
    expect((await stats(headers, '?foo=1')).status).toBe(400);
  });

  it('recording is best-effort: bad data is swallowed, not thrown', async () => {
    await expect(recordRejectedOrder({ message: 'no reason code' })).resolves.toBeUndefined();
    expect(await RejectedOrder.countDocuments()).toBe(0);
  });
});