import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { runSeed, DEFAULT_DEMO_PASSWORD } from '../../src/seed/seed.service.js';
import { Category } from '../../src/modules/assets/category.model.js';
import { Instrument } from '../../src/modules/assets/instrument.model.js';
import { AssetUnit } from '../../src/modules/assets/assetUnit.model.js';
import { User } from '../../src/modules/users/user.model.js';
import { Wallet } from '../../src/modules/wallet/wallet.model.js';
import { getPricingContext } from '../../src/modules/assets/catalog.service.js';
import { verifyLedgerIntegrity } from '../../src/modules/ledger/ledger.integrity.js';
import { connectTestDb, clearDb, disconnectTestDb } from '../helpers/db.js';

const app = createApp();

beforeAll(connectTestDb);
beforeEach(clearDb);
afterAll(disconnectTestDb);

describe('seed script', () => {
  it('creates labelled demo data, funded wallets and a consistent ledger', async () => {
    const summary = await runSeed();

    expect(summary).toEqual({ categories: 3, instruments: 6, users: 4, fundedUsers: 4, unitsMinted: 90 });
    expect(await AssetUnit.countDocuments({ isSeed: true })).toBe(90);
    expect(await Instrument.countDocuments({ isSeed: true })).toBe(6);
    expect(await Category.countDocuments({ isSeed: true })).toBe(3);

    const serials = await AssetUnit.distinct('serialNumber');
    expect(serials).toHaveLength(90);

    const wallets = await Wallet.find().lean();
    expect(wallets).toHaveLength(4);
    expect(wallets.every((w) => w.availablePaise === 10_000_000)).toBe(true);

    const report = await verifyLedgerIntegrity();
    expect(report.problems).toEqual([]);
  });

  it('is idempotent: a second run changes nothing', async () => {
    await runSeed();
    const again = await runSeed();

    expect(again).toEqual({ categories: 0, instruments: 0, users: 0, fundedUsers: 0, unitsMinted: 0 });
    expect(await AssetUnit.countDocuments()).toBe(90);
    expect(await User.countDocuments()).toBe(4);
    expect((await verifyLedgerIntegrity()).ok).toBe(true);
  });

  it('never overwrites a multiplier an admin changed', async () => {
    await runSeed();
    await Category.updateOne({ slug: 'event-tickets' }, { maxResaleBps: 30000 });
    await runSeed();

    expect((await Category.findOne({ slug: 'event-tickets' })).maxResaleBps).toBe(30000);
  });

  it('reproduces the brief’s example: ₹2,000 at 1.2x is capped at ₹2,400, and overrides work', async () => {
    await runSeed();
    const arena = await Instrument.findOne({ code: 'ARENA-27-FINAL-B' });
    const genesis = await Instrument.findOne({ code: 'GENESIS-001' });

    expect((await getPricingContext(arena._id)).pricing.maxResalePricePaise).toBe(240_000);
    const override = (await getPricingContext(genesis._id)).pricing;
    expect(override).toMatchObject({ multiplierSource: 'INSTRUMENT', maxResalePricePaise: 300_000 });
  });

  it('lets a demo trader log in and see their wallet and holdings', async () => {
    await runSeed();

    const login = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'demo.trader1@darkhold.local', password: DEFAULT_DEMO_PASSWORD });
    expect(login.status).toBe(200);
    const headers = { Authorization: `Bearer ${login.body.token}` };

    const wallet = await request(app).get('/api/v1/wallet').set(headers);
    expect(wallet.body.wallet.availablePaise).toBe(10_000_000);

    const portfolio = await request(app).get('/api/v1/portfolio').set(headers);
    expect(portfolio.body.holdings).toHaveLength(6);
    expect(portfolio.body.totals.totalUnits).toBeGreaterThan(0);
  });
});