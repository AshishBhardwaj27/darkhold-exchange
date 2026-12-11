import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { Wallet } from '../../src/modules/wallet/wallet.model.js';
import { LedgerTransaction } from '../../src/modules/ledger/ledger.model.js';
import { IdempotencyRecord } from '../../src/modules/idempotency/idempotency.model.js';
import { verifyLedgerIntegrity } from '../../src/modules/ledger/ledger.integrity.js';
import { reserveFunds } from '../../src/modules/wallet/wallet.service.js';
import { runInTransaction } from '../../src/utils/transaction.js';
import { connectTestDb, clearDb, disconnectTestDb } from '../helpers/db.js';
import { createUserDirect, tokenFor, bearer } from '../helpers/auth.js';
import { createFundedUser, balancesOf } from '../helpers/wallet.js';
import { mulberry32 } from '../helpers/engineFactory.js';

const app = createApp();
const TIMEOUT = 60_000;

beforeAll(connectTestDb);
beforeEach(clearDb);
afterAll(disconnectTestDb);

const post = (path, token, amountPaise, key = randomUUID()) =>
  request(app).post(path).set(bearer(token)).set('Idempotency-Key', key).send({ amountPaise });

describe('concurrent money operations', () => {
  it('20 simultaneous withdrawals can never overdraw the wallet', async () => {
    const user = await createFundedUser(100_000); // ₹1,000
    const token = tokenFor(user);

    // 20 x ₹100 against ₹1,000: exactly 10 may succeed.
    const responses = await Promise.all(
      Array.from({ length: 20 }, () => post('/api/v1/wallet/withdrawals', token, 10_000))
    );

    const ok = responses.filter((r) => r.status === 201);
    const refused = responses.filter((r) => r.status === 422);
    expect(ok).toHaveLength(10);
    expect(refused).toHaveLength(10);
    expect(refused.every((r) => r.body.error.code === 'INSUFFICIENT_FUNDS')).toBe(true);

    expect(await balancesOf(user)).toEqual({ available: 0, locked: 0 });
    expect((await verifyLedgerIntegrity()).problems).toEqual([]);
  }, TIMEOUT);

  it('10 simultaneous deposits with the SAME idempotency key credit exactly once', async () => {
    const user = await createUserDirect();
    const token = tokenFor(user);
    const key = randomUUID();

    const responses = await Promise.all(
      Array.from({ length: 10 }, () => post('/api/v1/wallet/deposits', token, 25_000, key))
    );

    expect(responses.every((r) => r.status === 201)).toBe(true);
    expect(responses.filter((r) => r.headers['idempotent-replayed'] === 'true')).toHaveLength(9);
    for (const r of responses) expect(r.body).toEqual(responses[0].body);

    expect(await balancesOf(user)).toEqual({ available: 25_000, locked: 0 });
    expect(await LedgerTransaction.countDocuments({ type: 'DEPOSIT' })).toBe(1);
    expect(await IdempotencyRecord.countDocuments()).toBe(1);
    expect((await verifyLedgerIntegrity()).problems).toEqual([]);
  }, TIMEOUT);

  it('20 simultaneous reservations cannot lock more money than the wallet holds', async () => {
    const user = await createFundedUser(50_000);

    const results = await Promise.allSettled(
      Array.from({ length: 20 }, (_, i) =>
        runInTransaction((session) =>
          reserveFunds({ userId: String(user._id), amountPaise: 10_000, ref: `race-${i}` }, session)
        )
      )
    );

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(5);
    expect(rejected).toHaveLength(15);
    expect(rejected.every((r) => r.reason.code === 'INSUFFICIENT_FUNDS')).toBe(true);

    expect(await balancesOf(user)).toEqual({ available: 0, locked: 50_000 });
    expect((await verifyLedgerIntegrity()).problems).toEqual([]);
  }, TIMEOUT);

  it('a mixed storm of deposits and withdrawals keeps every balance and the ledger consistent', async () => {
    const random = mulberry32(2026);
    const users = await Promise.all(Array.from({ length: 4 }, () => createFundedUser(100_000)));

    const operations = Array.from({ length: 60 }, () => {
      const user = users[Math.floor(random() * users.length)];
      const isDeposit = random() < 0.5;
      const amountPaise = (1 + Math.floor(random() * 5)) * 10_000;
      return { user, isDeposit, amountPaise };
    });

    const responses = await Promise.all(
      operations.map(({ user, isDeposit, amountPaise }) =>
        post(isDeposit ? '/api/v1/wallet/deposits' : '/api/v1/wallet/withdrawals', tokenFor(user), amountPaise)
      )
    );

    // Expected balances, from the operations that actually succeeded.
    const expected = new Map(users.map((u) => [String(u._id), 100_000]));
    operations.forEach((op, i) => {
      if (responses[i].status !== 201) {
        expect(responses[i].body.error.code).toBe('INSUFFICIENT_FUNDS');
        return;
      }
      const id = String(op.user._id);
      expected.set(id, expected.get(id) + (op.isDeposit ? op.amountPaise : -op.amountPaise));
    });

    for (const user of users) {
      const wallet = await Wallet.findOne({ userId: user._id }).lean();
      expect(wallet.availablePaise).toBe(expected.get(String(user._id)));
      expect(wallet.availablePaise).toBeGreaterThanOrEqual(0);
    }
    expect((await verifyLedgerIntegrity()).problems).toEqual([]);
  }, TIMEOUT);
});