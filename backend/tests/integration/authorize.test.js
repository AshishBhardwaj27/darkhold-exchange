import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import express from 'express';
import request from 'supertest';
import { authenticate } from '../../src/middleware/auth.js';
import { authorize } from '../../src/middleware/authorize.js';
import { errorHandler } from '../../src/middleware/errorHandler.js';
import { ROLE } from '../../src/modules/users/user.constants.js';
import { connectTestDb, clearDb, disconnectTestDb } from '../helpers/db.js';
import { createUserDirect, tokenFor, bearer } from '../helpers/auth.js';

// A tiny app with one admin-only route, so we test the middleware itself.
const app = express();
app.get('/admin-only', authenticate, authorize(ROLE.ADMIN), (req, res) => res.json({ ok: true }));
app.use(errorHandler);

beforeAll(connectTestDb);
beforeEach(clearDb);
afterAll(disconnectTestDb);

describe('role-based authorization', () => {
  it('returns 401 without a token', async () => {
    const res = await request(app).get('/admin-only');
    expect(res.status).toBe(401);
  });

  it('returns 403 for a normal USER', async () => {
    const user = await createUserDirect({ role: ROLE.USER });
    const res = await request(app).get('/admin-only').set(bearer(tokenFor(user)));

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('allows an ADMIN', async () => {
    const admin = await createUserDirect({ role: ROLE.ADMIN });
    const res = await request(app).get('/admin-only').set(bearer(tokenFor(admin)));

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
  });

  it('uses the role stored in the database, so a demotion applies to existing tokens', async () => {
    const admin = await createUserDirect({ role: ROLE.ADMIN });
    const token = tokenFor(admin);

    admin.role = ROLE.USER;
    await admin.save();

    const res = await request(app).get('/admin-only').set(bearer(token));
    expect(res.status).toBe(403);
  });
});