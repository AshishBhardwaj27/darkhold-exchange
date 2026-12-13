import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { ROLE } from '../../src/modules/users/user.constants.js';
import { resetAllMarkets } from '../../src/modules/orders/marketState.js';
import { verifyExchangeInvariants } from '../../src/modules/orders/orders.invariants.js';
import { connectTestDb, clearDb, disconnectTestDb } from '../helpers/db.js';
import { createUserDirect, tokenFor, bearer } from '../helpers/auth.js';

const app = createApp();

beforeAll(connectTestDb);
beforeEach(async () => {
  await clearDb();
  resetAllMarkets();
});
afterAll(disconnectTestDb);

const api = (method, path, headers = {}, body, key) => {
  let req = request(app)[method](`/api/v1${path}`).set(headers);
  if (key) req = req.set('Idempotency-Key', key);
  return body === undefined ? req : req.send(body);
};

async function signUp(name) {
  const res = await api('post', '/auth/register', {}, {
    email: `${name}@example.com`,
    username: name,
    password: 'Passw0rd!x',
    fullName: `${name} Tester`,
  });
  expect(res.status).toBe(201);
  return { id: res.body.user.id, headers: bearer(res.body.token) };
}

describe('complete lifecycle over HTTP', () => {
  it('a ticket goes from creation through two sales, with money, history and the audit trail all consistent', async () => {
    // ---- an admin sets up a market ----
    const admin = bearer(tokenFor(await createUserDirect({ role: ROLE.ADMIN })));
    const category = await api('post', '/admin/categories', admin, { slug: 'e2e-events', name: 'E2E Events', maxResaleBps: 12000 });
    expect(category.status).toBe(201);
    const created = await api('post', '/admin/instruments', admin, {
      code: 'E2E-FINAL', name: 'E2E Final', categoryId: category.body.category.id, faceValuePaise: 200_000,
    });
    expect(created.status).toBe(201);
    const market = created.body.instrument;
    expect(market.pricing.maxResalePricePaise).toBe(240_000); // ₹2,000 x 1.2

    // ---- three people sign up; alice gets 3 tickets; bob and carol add money ----
    const alice = await signUp('alice');
    const bob = await signUp('bob');
    const carol = await signUp('carol');

    const grant = await api('post', `/admin/instruments/${market.id}/grant-units`, admin, { userId: alice.id, quantity: 3 }, randomUUID());
    expect(grant.status).toBe(201);
    expect((await api('post', '/wallet/deposits', bob.headers, { amountPaise: 1_000_000 }, randomUUID())).status).toBe(201);
    expect((await api('post', '/wallet/deposits', carol.headers, { amountPaise: 1_000_000 }, randomUUID())).status).toBe(201);

    const order = (who, body) => api('post', '/orders', who.headers, { instrumentId: market.id, ...body }, randomUUID());

    // ---- alice lists tickets; the collar stops a greedy price ----
    const greedy = await order(alice, { side: 'SELL', type: 'LIMIT', pricePaise: 250_000, quantity: 1 });
    expect(greedy.status).toBe(422);
    expect(greedy.body.error.code).toBe('PRICE_ABOVE_COLLAR');

    const listing = await order(alice, { side: 'SELL', type: 'LIMIT', pricePaise: 230_000, quantity: 2 });
    expect(listing.status).toBe(201);
    expect(listing.body.order.status).toBe('OPEN');

    const book = await api('get', `/markets/${market.id}/book`);
    expect(book.body.asks).toEqual([{ price: 230_000, quantity: 2, orderCount: 1 }]);

    // ---- bob buys one (limit ₹2,400) and pays the resting price, ₹2,300 ----
    const bobBuy = await order(bob, { side: 'BUY', type: 'LIMIT', pricePaise: 240_000, quantity: 1 });
    expect(bobBuy.body.order.status).toBe('FILLED');
    expect(bobBuy.body.trades[0]).toMatchObject({ pricePaise: 230_000, role: 'TAKER' });
    expect((await api('get', '/wallet', bob.headers)).body.wallet).toMatchObject({ availablePaise: 770_000, lockedPaise: 0 });

    // ---- alice was paid, and withdraws part of it ----
    expect((await api('get', '/wallet', alice.headers)).body.wallet.availablePaise).toBe(230_000);
    const withdrawal = await api('post', '/wallet/withdrawals', alice.headers, { amountPaise: 100_000 }, randomUUID());
    expect(withdrawal.body.wallet.availablePaise).toBe(130_000);

    expect((await api('get', '/portfolio', alice.headers)).body.holdings[0]).toMatchObject({ ownedUnits: 1, listedUnits: 1, totalUnits: 2 });
    expect((await api('get', '/portfolio', bob.headers)).body.holdings[0]).toMatchObject({ ownedUnits: 1, listedUnits: 0 });

    // ---- alice cancels the rest of her listing and gets her ticket back ----
    const cancelled = await api('delete', `/orders/${listing.body.order.id}`, alice.headers);
    expect(cancelled.body.order).toMatchObject({ status: 'CANCELLED', filledQuantity: 1 });
    expect((await api('get', '/portfolio', alice.headers)).body.holdings[0]).toMatchObject({ ownedUnits: 2, listedUnits: 0 });

    // ---- bob resells the ticket; carol takes it with a market order ----
    const relist = await order(bob, { side: 'SELL', type: 'LIMIT', pricePaise: 235_000, quantity: 1 });
    expect(relist.body.order.status).toBe('OPEN');

    const carolBuy = await order(carol, { side: 'BUY', type: 'MARKET', quantity: 1 });
    expect(carolBuy.body.order.status).toBe('FILLED');
    expect(carolBuy.body.trades[0].pricePaise).toBe(235_000);

    expect((await api('get', '/wallet', carol.headers)).body.wallet).toMatchObject({ availablePaise: 765_000, lockedPaise: 0 }); // reserved ₹2,400, paid ₹2,350
    expect((await api('get', '/wallet', bob.headers)).body.wallet.availablePaise).toBe(1_005_000);
    expect((await api('get', '/portfolio', bob.headers)).body.holdings).toEqual([]); // sold his only ticket
    expect((await api('get', '/portfolio', carol.headers)).body.holdings[0]).toMatchObject({ ownedUnits: 1 });

    // ---- histories ----
    const bobTrades = await api('get', '/trades/mine', bob.headers);
    expect(bobTrades.body.items.map((t) => [t.side, t.pricePaise])).toEqual([['SELL', 235_000], ['BUY', 230_000]]);
    expect((await api('get', '/trades/mine', carol.headers)).body.items).toHaveLength(1);

    const aliceHistory = await api('get', '/orders?view=history', alice.headers);
    expect(aliceHistory.body.items).toHaveLength(1);
    expect(aliceHistory.body.items[0]).toMatchObject({ status: 'CANCELLED', filledQuantity: 1, filledValuePaise: 230_000 });

    // ---- the admin's view: the rejected attempt, the mint, and a clean ledger ----
    const rejected = await api('get', '/admin/rejected-orders', admin);
    expect(rejected.body.items).toHaveLength(1);
    expect(rejected.body.items[0]).toMatchObject({ reasonCode: 'PRICE_ABOVE_COLLAR', pricePaise: 250_000 });
    expect((await api('get', '/admin/audit-logs?action=UNITS_GRANTED', admin)).body.items).toHaveLength(1);
    expect((await api('get', '/admin/ledger/integrity', admin)).body.ok).toBe(true);

    // ---- every invariant, including "no ticket was sold by someone who did not own it" ----
    const report = await verifyExchangeInvariants();
    expect(report.problems).toEqual([]);
    expect(report.stats.markets[market.id].trades).toBe(2);
  }, 60_000);
});