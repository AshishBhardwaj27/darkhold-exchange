import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { User } from '../../src/modules/users/user.model.js';
import { ROLE } from '../../src/modules/users/user.constants.js';
import { connectTestDb, clearDb, disconnectTestDb } from '../helpers/db.js';
import { createUserDirect, tokenFor, bearer } from '../helpers/auth.js';

const app = createApp();

beforeAll(connectTestDb);
beforeEach(clearDb);
afterAll(disconnectTestDb);

describe('/api/v1/users/me', () => {
  it('GET requires authentication', async () => {
    const res = await request(app).get('/api/v1/users/me');
    expect(res.status).toBe(401);
  });

  it('GET returns the profile', async () => {
    const user = await createUserDirect({ fullName: 'Bob Builder' });
    const res = await request(app).get('/api/v1/users/me').set(bearer(tokenFor(user)));

    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ fullName: 'Bob Builder', role: ROLE.USER });
  });

  it('PATCH updates the name and phone, and null clears the phone', async () => {
    const user = await createUserDirect();
    const headers = bearer(tokenFor(user));

    const updated = await request(app)
      .patch('/api/v1/users/me')
      .set(headers)
      .send({ fullName: '  New Name  ', phone: '+919876543210' });
    expect(updated.status).toBe(200);
    expect(updated.body.user).toMatchObject({ fullName: 'New Name', phone: '+919876543210' });

    const cleared = await request(app).patch('/api/v1/users/me').set(headers).send({ phone: null });
    expect(cleared.body.user.phone).toBeNull();
  });

  it.each([
    ['role', { role: 'ADMIN' }],
    ['email', { email: 'hacker@example.com' }],
    ['tokenVersion', { tokenVersion: 99 }],
    ['an empty body', {}],
    ['a bad phone number', { phone: 'call-me' }],
  ])('PATCH rejects %s', async (_name, body) => {
    const user = await createUserDirect();
    const res = await request(app)
      .patch('/api/v1/users/me')
      .set(bearer(tokenFor(user)))
      .send(body);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');

    const stored = await User.findById(user._id);
    expect(stored.role).toBe(ROLE.USER);
    expect(stored.tokenVersion).toBe(0);
  });
});