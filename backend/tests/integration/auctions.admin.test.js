import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { Auction } from '../../src/modules/auctions/auction.model.js';
import { AuditLog } from '../../src/modules/audit/audit.model.js';
import { AssetUnit } from '../../src/modules/assets/assetUnit.model.js';
import { UNIT_STATUS } from '../../src/modules/assets/assets.constants.js';
import { LedgerTransaction } from '../../src/modules/ledger/ledger.model.js';
import { verifyAuctionInvariants } from '../../src/modules/auctions/auctions.invariants.js';
import { verifyExchangeInvariants } from '../../src/modules/orders/orders.invariants.js';
import { sweepExpiredAuctions } from '../../src/modules/auctions/auctions.sweeper.js';
import { eventBus, EVENTS } from '../../src/modules/websocket/eventBus.js';
import { ROLE } from '../../src/modules/users/user.constants.js';
import { connectTestDb, clearDb, disconnectTestDb } from '../helpers/db.js';
import { createUserDirect, tokenFor, bearer } from '../helpers/auth.js';
import { createTrader } from '../helpers/market.js';
import { makeAuctionClient, startAuction, STEADY, age, unitStates, waitUntil } from '../helpers/auctions.js';

const app = createApp();
const client = makeAuctionClient(app);

const closed = [];
const onClosed = (event) => closed.push(event);

beforeAll(async () => {
  await connectTestDb();
  eventBus.on(EVENTS.AUCTION_CLOSED, onClosed);
});
beforeEach(async () => {
  await clearDb();
  closed.length = 0;
});
afterAll(async () => {
  eventBus.off(EVENTS.AUCTION_CLOSED, onClosed);
  await disconnectTestDb();
});

async function createAdmin() {
  const user = await createUserDirect({ role: ROLE.ADMIN });
  return { user, headers: bearer(tokenFor(user)) };
}
const adminCancel = (who, id) => request(app).post(`/api/v1/admin/auctions/${id}/cancel`).set(who.headers ?? {});
const adminInvariants = (who) => request(app).get('/api/v1/admin/auctions/invariants').set(who.headers ?? {});

describe('admin cancel', () => {
  it('is for admins only', async () => {
    const { seller, id } = await startAuction(client, STEADY);
    expect((await adminCancel({}, id)).status).toBe(401);
    expect((await adminCancel(seller, id)).status).toBe(403);
    expect((await Auction.findById(id).lean()).status).toBe('ACTIVE');
  });

  it("cancels someone else's auction, returns the tickets, records who did it, and tells the seller", async () => {
    const { instrument, seller, id } = await startAuction(client, STEADY);
    const admin = await createAdmin();

    const res = await adminCancel(admin, id);
    expect(res.status).toBe(200);
    expect(res.body.auction.status).toBe('CANCELLED');
    expect(await unitStates(instrument, seller.user)).toEqual({ OWNED: 3 });

    const saved = await Auction.findById(id).lean();
    expect(String(saved.cancelledBy)).toBe(String(admin.user._id));
    const audit = await AuditLog.findOne({ action: 'AUCTION_CANCELLED', entityId: id }).lean();
    expect(audit.meta).toMatchObject({ byAdmin: true });

    await waitUntil(() => closed.length >= 1);
    expect(closed[0]).toMatchObject({ reason: 'CANCELLED', byAdmin: true, sellerId: String(seller.user._id) });
  });

  it('refuses an auction that already sold, and an unknown one', async () => {
    const { id } = await startAuction(client, STEADY);
    const buyer = await createTrader({ funds: 1_000_000 });
    await client.accept(buyer, id);
    const admin = await createAdmin();

    const sold = await adminCancel(admin, id);
    expect(sold.status).toBe(409);
    expect(sold.body.error.code).toBe('AUCTION_NOT_CANCELLABLE');
    expect((await adminCancel(admin, 'c'.repeat(24))).status).toBe(404);
  });
});

describe('auction invariants', () => {
  it('are healthy after sales, cancellations and expiries', async () => {
    const admin = await createAdmin();
    const sold = await startAuction(client, STEADY);
    await client.accept(await createTrader({ funds: 1_000_000 }), sold.id);
    const cancelled = await startAuction(client, STEADY);
    await client.cancel(cancelled.seller, cancelled.id);
    const expired = await startAuction(client);
    await age(expired.id, 30);
    await sweepExpiredAuctions();
    await startAuction(client, STEADY); // one still running

    const res = await adminInvariants(admin);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, problems: [], stats: { auctions: 4, active: 1, sold: 1, cancelled: 1, expired: 1 } });
    expect((await verifyExchangeInvariants()).problems).toEqual([]);
  });

  it('are admin-only', async () => {
    const { seller } = await startAuction(client, STEADY);
    expect((await adminInvariants({})).status).toBe(401);
    expect((await adminInvariants(seller)).status).toBe(403);
  });

  it('notice an active auction whose tickets are no longer locked, and the exchange-wide check reports it too', async () => {
    const { id } = await startAuction(client, STEADY);
    await AssetUnit.updateMany({ lockedByAuctionId: id }, { $set: { status: UNIT_STATUS.OWNED, lockedByAuctionId: null } });

    const report = await verifyAuctionInvariants();
    expect(report.ok).toBe(false);
    expect(report.problems.join('\n')).toContain('holds 0');

    const exchange = await verifyExchangeInvariants();
    expect(exchange.ok).toBe(false);
    expect(exchange.problems.some((p) => p.startsWith('auctions:'))).toBe(true);
  });

  it('notice a sale with no ledger transaction, and an auction that ended long ago but is still active', async () => {
    const sold = await startAuction(client, STEADY);
    await client.accept(await createTrader({ funds: 1_000_000 }), sold.id);
    await LedgerTransaction.deleteMany({ uniqueRef: `auction:${sold.id}` });

    const stuck = await startAuction(client);
    await age(stuck.id, 25 + 120); // ended two minutes ago, and nobody swept it

    const { problems } = await verifyAuctionInvariants();
    expect(problems.some((p) => p.includes(`auction ${sold.id}`) && p.includes('no ledger transaction'))).toBe(true);
    expect(problems.some((p) => p.includes(`auction ${stuck.id}`) && p.includes('still ACTIVE'))).toBe(true);
  });
});