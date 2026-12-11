import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { User } from '../../src/modules/users/user.model.js';
import { Wallet } from '../../src/modules/wallet/wallet.model.js';
import { AuditLog } from '../../src/modules/audit/audit.model.js';
import { verifyLedgerIntegrity } from '../../src/modules/ledger/ledger.integrity.js';
import { connectTestDb, clearDb, disconnectTestDb } from '../helpers/db.js';
import { createUserDirect, tokenFor, bearer } from '../helpers/auth.js';

const app = createApp();

beforeAll(connectTestDb);
beforeEach(clearDb);
afterAll(disconnectTestDb);

const asUser = async () => {
  const user = await createUserDirect();
  return { user, token: tokenFor(user) };
};
const getWallet = (token) => request(app).get('/api/v1/wallet').set(bearer(token));
const deposit = (token, amountPaise, key = randomUUID()) =>
  request(app).post('/api/v1/wallet/deposits').set(bearer(token)).set('Idempotency-Key', key).send({ amountPaise });
const withdraw = (token, amountPaise, key = randomUUID()) =>
  request(app).post('/api/v1/wallet/withdrawals').set(bearer(token)).set('Idempotency-Key', key).send({ amountPaise });
const history = (token, query = '') => request(app).get(`/api/v1/wallet/transactions${query}`).set(bearer(token));

describe('wallet creation', () => {
  it('registration creates an empty wallet', async () => {
    const res = await request(app).post('/api/v1/auth/register').send({
      email: 'w@example.com', username: 'wally', password: 'TestPassword123!', fullName: 'Wally West',
    });
    expect(res.status).toBe(201);

    const wallet = await getWallet(res.body.token);
    expect(wallet.status).toBe(200);
    expect(wallet.body.wallet).toMatchObject({ availablePaise: 0, lockedPaise: 0, totalPaise: 0 });
    expect(await Wallet.countDocuments()).toBe(1);
  });

  it('a failed registration leaves no orphan user or wallet', async () => {
    const body = { email: 'w@example.com', username: 'wally', password: 'TestPassword123!', fullName: 'Wally West' };
    await request(app).post('/api/v1/auth/register').send(body);
    const again = await request(app).post('/api/v1/auth/register').send({ ...body, username: 'other' });

    expect(again.status).toBe(409);
    expect(await User.countDocuments()).toBe(1);
    expect(await Wallet.countDocuments()).toBe(1);
  });

  it('creates a wallet on first use for users who registered before wallets existed', async () => {
    const { token } = await asUser(); // createUserDirect makes no wallet
    expect(await Wallet.countDocuments()).toBe(0);

    const res = await getWallet(token);
    expect(res.status).toBe(200);
    expect(res.body.wallet.availablePaise).toBe(0);
    expect(await Wallet.countDocuments()).toBe(1);
  });

  it('requires authentication', async () => {
    expect((await request(app).get('/api/v1/wallet')).status).toBe(401);
    expect((await request(app).post('/api/v1/wallet/deposits').send({ amountPaise: 500 })).status).toBe(401);
  });
});

describe('deposits', () => {
  it('requires a valid Idempotency-Key header', async () => {
    const { token } = await asUser();

    const missing = await request(app).post('/api/v1/wallet/deposits').set(bearer(token)).send({ amountPaise: 5000 });
    expect(missing.status).toBe(400);
    expect(missing.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');

    const bad = await deposit(token, 5000, 'short');
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('IDEMPOTENCY_KEY_INVALID');
  });

  it('credits the wallet, records the ledger history and writes an audit log', async () => {
    const { token } = await asUser();
    const res = await deposit(token, 500_000);

    expect(res.status).toBe(201);
    expect(res.body.wallet).toMatchObject({ availablePaise: 500_000, lockedPaise: 0, totalPaise: 500_000 });
    expect(res.body.transaction).toMatchObject({ type: 'DEPOSIT', amountPaise: 500_000 });

    expect((await getWallet(token)).body.wallet.availablePaise).toBe(500_000);

    const list = await history(token);
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0]).toMatchObject({ type: 'DEPOSIT', bucket: 'AVAILABLE', deltaPaise: 500_000 });

    expect(await AuditLog.countDocuments({ action: 'WALLET_DEPOSIT' })).toBe(1);
    expect((await verifyLedgerIntegrity()).ok).toBe(true);
  });

  it('replaying the same key and body credits once and returns the saved response', async () => {
    const { token } = await asUser();
    const key = randomUUID();

    const first = await deposit(token, 10_000, key);
    const second = await deposit(token, 10_000, key);

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(first.headers['idempotent-replayed']).toBeUndefined();
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(second.body).toEqual(first.body);
    expect((await getWallet(token)).body.wallet.availablePaise).toBe(10_000);
  });

  it('the same key with a different amount is rejected', async () => {
    const { token } = await asUser();
    const key = randomUUID();
    await deposit(token, 10_000, key);

    const res = await deposit(token, 20_000, key);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
    expect((await getWallet(token)).body.wallet.availablePaise).toBe(10_000);
  });

  it('different users can use the same key independently', async () => {
    const a = await asUser();
    const b = await asUser();
    const key = randomUUID();

    expect((await deposit(a.token, 1_000, key)).status).toBe(201);
    expect((await deposit(b.token, 1_000, key)).status).toBe(201);
    expect((await getWallet(a.token)).body.wallet.availablePaise).toBe(1_000);
    expect((await getWallet(b.token)).body.wallet.availablePaise).toBe(1_000);
  });

  it.each([
    ['zero', 0],
    ['negative', -500],
    ['below the minimum', 99],
    ['fractional', 150.5],
    ['a string', '500'],
    ['null', null],
    ['above the maximum', 100_000_001],
  ])('rejects an amount that is %s', async (_name, amountPaise) => {
    const { token } = await asUser();
    const res = await deposit(token, amountPaise);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect((await getWallet(token)).body.wallet.availablePaise).toBe(0);
  });

  it('rejects unexpected fields such as a userId', async () => {
    const { token } = await asUser();
    const res = await request(app)
      .post('/api/v1/wallet/deposits')
      .set(bearer(token))
      .set('Idempotency-Key', randomUUID())
      .send({ amountPaise: 5000, userId: 'someone-else' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('withdrawals', () => {
  it('debits the wallet', async () => {
    const { token } = await asUser();
    await deposit(token, 50_000);

    const res = await withdraw(token, 20_000);
    expect(res.status).toBe(201);
    expect(res.body.wallet.availablePaise).toBe(30_000);
    expect(res.body.transaction.type).toBe('WITHDRAWAL');
    expect((await verifyLedgerIntegrity()).ok).toBe(true);
  });

  it('refuses to overdraw, leaves the balance alone, and the key can be retried', async () => {
    const { token } = await asUser();
    await deposit(token, 50_000);
    const key = randomUUID();

    const tooMuch = await withdraw(token, 60_000, key);
    expect(tooMuch.status).toBe(422);
    expect(tooMuch.body.error.code).toBe('INSUFFICIENT_FUNDS');
    expect((await getWallet(token)).body.wallet.availablePaise).toBe(50_000);

    // A failed operation is not remembered, so the same key may be used again.
    const retry = await withdraw(token, 10_000, key);
    expect(retry.status).toBe(201);
    expect(retry.body.wallet.availablePaise).toBe(40_000);
  });

  it('cannot withdraw from an empty, brand-new wallet', async () => {
    const { token } = await asUser();
    const res = await withdraw(token, 100);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('INSUFFICIENT_FUNDS');
  });
});

describe('transaction history', () => {
  it('paginates newest first with a cursor and no duplicates', async () => {
    const { token } = await asUser();
    for (let i = 1; i <= 5; i += 1) await deposit(token, i * 1_000);

    const page1 = await history(token, '?limit=2');
    expect(page1.body.items.map((i) => i.amountPaise)).toEqual([5_000, 4_000]);
    expect(page1.body.nextCursor).toBeTruthy();

    const page2 = await history(token, `?limit=2&cursor=${page1.body.nextCursor}`);
    expect(page2.body.items.map((i) => i.amountPaise)).toEqual([3_000, 2_000]);

    const page3 = await history(token, `?limit=2&cursor=${page2.body.nextCursor}`);
    expect(page3.body.items.map((i) => i.amountPaise)).toEqual([1_000]);
    expect(page3.body.nextCursor).toBeNull();
  });

  it("never shows another user's transactions", async () => {
    const a = await asUser();
    const b = await asUser();
    await deposit(a.token, 5_000);

    const res = await history(b.token);
    expect(res.status).toBe(200);
    expect(res.body.items).toEqual([]);
  });

  it('rejects a malformed cursor or limit', async () => {
    const { token } = await asUser();
    expect((await history(token, '?cursor=not-an-id')).status).toBe(400);
    expect((await history(token, '?limit=0')).status).toBe(400);
    expect((await history(token, '?limit=1000')).status).toBe(400);
    expect((await history(token, '?userId=abc')).status).toBe(400);
  });
});