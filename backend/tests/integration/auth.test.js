import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { createApp } from '../../src/app.js';
import { env } from '../../src/config/env.js';
import { User } from '../../src/modules/users/user.model.js';
import { USER_STATUS, ROLE } from '../../src/modules/users/user.constants.js';
import { connectTestDb, clearDb, disconnectTestDb } from '../helpers/db.js';
import { bearer } from '../helpers/auth.js';

const app = createApp();

const VALID = {
  email: 'Alice@Example.com',
  username: 'alice_1',
  password: 'Passw0rd!x',
  fullName: 'Alice Doe',
};

const register = (body = VALID) => request(app).post('/api/v1/auth/register').send(body);
const login = (body) => request(app).post('/api/v1/auth/login').send(body);
const fieldsOf = (res) => res.body.error.details.map((d) => d.field);

beforeAll(connectTestDb);
beforeEach(clearDb);
afterAll(disconnectTestDb);

describe('POST /api/v1/auth/register', () => {
  it('creates an account and returns a token', async () => {
    const res = await register();

    expect(res.status).toBe(201);
    expect(typeof res.body.token).toBe('string');
    expect(res.body.user).toMatchObject({
      email: 'alice@example.com', // normalised to lowercase
      username: 'alice_1',
      fullName: 'Alice Doe',
      role: ROLE.USER,
      phone: null,
    });
    expect(Object.keys(res.body.user).sort()).toEqual(
      ['createdAt', 'email', 'fullName', 'id', 'phone', 'role', 'username']
    );
  });

  it('stores a bcrypt hash, never the plain password', async () => {
    await register();
    const stored = await User.findOne({ username: 'alice_1' }).select('+passwordHash');

    expect(stored.passwordHash).toMatch(/^\$2[aby]\$/);
    expect(stored.passwordHash).not.toContain(VALID.password);
  });

  it('always creates a USER and rejects attempts to set the role', async () => {
    const res = await register({ ...VALID, role: ROLE.ADMIN });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(fieldsOf(res)).toContain('role');
    expect(await User.countDocuments()).toBe(0);
  });

  it('rejects a duplicate email regardless of letter case', async () => {
    await register();
    const res = await register({ ...VALID, email: 'ALICE@EXAMPLE.COM', username: 'alice_2' });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMAIL_TAKEN');
  });

  it('rejects a duplicate username', async () => {
    await register();
    const res = await register({ ...VALID, email: 'other@example.com' });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('USERNAME_TAKEN');
  });

  it.each([
    ['too short', 'Ab1'],
    ['has no number', 'OnlyLettersHere'],
    ['has no letter', '12345678901'],
    ['is longer than 72 bytes', 'a1'.repeat(40)],
  ])('rejects a password that %s', async (_name, password) => {
    const res = await register({ ...VALID, password });

    expect(res.status).toBe(400);
    expect(fieldsOf(res)).toContain('password');
  });

  it('rejects an invalid email and username', async () => {
    const res = await register({ ...VALID, email: 'not-an-email', username: 'A B' });

    expect(res.status).toBe(400);
    expect(fieldsOf(res)).toEqual(expect.arrayContaining(['email', 'username']));
  });

  it('rejects malformed JSON with a clean error', async () => {
    const res = await request(app)
      .post('/api/v1/auth/register')
      .set('Content-Type', 'application/json')
      .send('{"email": ');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });

  it('rejects an oversized body', async () => {
    const res = await register({ ...VALID, fullName: 'x'.repeat(20000) });

    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });
});

describe('POST /api/v1/auth/login', () => {
  beforeEach(async () => {
    await register();
  });

  it('logs in with the right credentials (email is case-insensitive)', async () => {
    const res = await login({ email: 'ALICE@example.com', password: VALID.password });

    expect(res.status).toBe(200);
    expect(typeof res.body.token).toBe('string');
    expect(res.body.user.username).toBe('alice_1');
  });

  it('gives the same error for a wrong password and an unknown email', async () => {
    const wrongPassword = await login({ email: 'alice@example.com', password: 'WrongPassw0rd' });
    const unknownEmail = await login({ email: 'nobody@example.com', password: 'WrongPassw0rd' });

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(wrongPassword.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(unknownEmail.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(unknownEmail.body.error.message).toBe(wrongPassword.body.error.message);
  });

  it('rejects a NoSQL injection attempt before it reaches the database', async () => {
    const res = await login({ email: { $gt: '' }, password: 'anything' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('blocks suspended accounts', async () => {
    await User.updateOne({ username: 'alice_1' }, { status: USER_STATUS.SUSPENDED });
    const res = await login({ email: 'alice@example.com', password: VALID.password });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_SUSPENDED');
  });
});

describe('GET /api/v1/auth/me (token checks)', () => {
  const me = (headers = {}) => request(app).get('/api/v1/auth/me').set(headers);

  it('returns the current user for a valid token', async () => {
    const { body } = await register();
    const res = await me(bearer(body.token));

    expect(res.status).toBe(200);
    expect(res.body.user.id).toBe(body.user.id);
  });

  it('requires an Authorization header', async () => {
    const res = await me();
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('AUTH_REQUIRED');
  });

  it('rejects a malformed Authorization header', async () => {
    const res = await me({ Authorization: 'Token abc' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('AUTH_REQUIRED');
  });

  it('rejects garbage, tampered and wrongly signed tokens', async () => {
    const { body } = await register();
    const tampered = body.token.slice(0, -2) + (body.token.endsWith('aa') ? 'bb' : 'aa');
    const wrongSecret = jwt.sign({ tv: 0 }, 'a-completely-different-secret-value-123456', {
      subject: body.user.id,
    });

    for (const token of ['garbage', tampered, wrongSecret]) {
      const res = await me(bearer(token));
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('INVALID_TOKEN');
    }
  });

  it('rejects a token that claims no signature algorithm ("alg: none")', async () => {
    const { body } = await register();
    const encode = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
    const forged = `${encode({ alg: 'none', typ: 'JWT' })}.${encode({ sub: body.user.id, tv: 0 })}.`;

    const res = await me(bearer(forged));
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_TOKEN');
  });

  it('rejects an expired token', async () => {
    const { body } = await register();
    const expired = jwt.sign({ tv: 0 }, env.JWT_SECRET, {
      algorithm: 'HS256',
      subject: body.user.id,
      expiresIn: -10,
    });

    const res = await me(bearer(expired));
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('TOKEN_EXPIRED');
  });

  it('rejects a valid token whose user no longer exists', async () => {
    const { body } = await register();
    await User.deleteMany({});

    const res = await me(bearer(body.token));
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('SESSION_REVOKED');
  });

  it('rejects the token of a suspended user', async () => {
    const { body } = await register();
    await User.updateOne({ username: 'alice_1' }, { status: USER_STATUS.SUSPENDED });

    const res = await me(bearer(body.token));
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_SUSPENDED');
  });
});

describe('POST /api/v1/auth/logout', () => {
  it('invalidates the token; logging in again gives a working one', async () => {
    const { body } = await register();

    const out = await request(app).post('/api/v1/auth/logout').set(bearer(body.token));
    expect(out.status).toBe(204);

    const stale = await request(app).get('/api/v1/auth/me').set(bearer(body.token));
    expect(stale.status).toBe(401);
    expect(stale.body.error.code).toBe('SESSION_REVOKED');

    const again = await login({ email: 'alice@example.com', password: VALID.password });
    const fresh = await request(app).get('/api/v1/auth/me').set(bearer(again.body.token));
    expect(fresh.status).toBe(200);
  });

  it('requires authentication', async () => {
    const res = await request(app).post('/api/v1/auth/logout');
    expect(res.status).toBe(401);
  });
});