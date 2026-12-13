import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { connectTestDb, clearDb, disconnectTestDb } from '../helpers/db.js';
import { createApp } from '../../src/app.js';
import { Wallet } from '../../src/modules/wallet/wallet.model.js';
import { AssetUnit } from '../../src/modules/assets/assetUnit.model.js';
import { Trade } from '../../src/modules/orders/trade.model.js';
import { resetAllMarkets } from '../../src/modules/orders/marketState.js';
import { recoverMarkets } from '../../src/modules/orders/recovery.js';
import { verifyExchangeInvariants } from '../../src/modules/orders/orders.invariants.js';
import { createUnitsDirect } from '../helpers/catalog.js';
import { mulberry32 } from '../helpers/engineFactory.js';
import { createMarket, createTrader, makeClient, orderBody } from '../helpers/market.js';

const app = createApp();
const { place, cancel } = makeClient(app);

beforeAll(connectTestDb);
beforeEach(async () => {
  await clearDb();
  resetAllMarkets();
});
afterAll(disconnectTestDb);

const WAVES = 4;
const REQUESTS_PER_WAVE = 40;

describe('whole-exchange stress: concurrent orders and cancels, with restarts between waves', () => {
  it.each([11, 22, 33])(
    'keeps every invariant, creates no money or tickets and never fails with a 5xx (seed %i)',
    async (seed) => {
      const random = mulberry32(seed);
      const a = await createMarket();
      const b = await createMarket({ faceValuePaise: 100_000, maxResaleBps: 15_000 });
      const markets = [a.instrument, b.instrument];

      const sellers = [];
      for (let i = 0; i < 3; i += 1) {
        const seller = await createTrader({ instrument: a.instrument, units: 12 });
        await createUnitsDirect(b.instrument, seller.user, 12);
        sellers.push(seller);
      }
      const buyers = await Promise.all(Array.from({ length: 4 }, () => createTrader({ funds: 4_000_000 })));
      const traders = [...sellers, ...buyers];
      const totalMoney = 4 * 4_000_000;

      let open = []; // orders that were resting when we last looked: candidates for cancelling

      for (let wave = 0; wave < WAVES; wave += 1) {
        const requests = [];
        for (let i = 0; i < REQUESTS_PER_WAVE; i += 1) {
          if (random() < 0.2 && open.length > 0) {
            const { trader, id } = open.splice(Math.floor(random() * open.length), 1)[0];
            requests.push(cancel(trader, id).then((res) => ({ kind: 'cancel', res })));
            continue;
          }
          const instrument = markets[Math.floor(random() * 2)];
          const face = instrument.faceValuePaise;
          const trader = traders[Math.floor(random() * traders.length)];
          const side = random() < 0.5 ? 'BUY' : 'SELL';
          const quantity = 1 + Math.floor(random() * 4);
          const price = (Math.floor((face * 0.9) / 100) + Math.floor(random() * Math.floor((face * 0.3) / 100))) * 100;
          const body =
            random() < 0.25
              ? orderBody(instrument, side, 'MARKET', quantity)
              : orderBody(instrument, side, 'LIMIT', quantity, price);
          requests.push(place(trader, body).then((res) => ({ kind: 'place', res, trader })));
        }

        const results = await Promise.all(requests);
        for (const { kind, res, trader } of results) {
          if (kind === 'cancel') {
            expect([200, 409]).toContain(res.status); // 409 = it was filled before the cancel got its turn
          } else {
            expect([201, 422]).toContain(res.status);
            if (res.status === 422) {
              expect(['INSUFFICIENT_FUNDS', 'INSUFFICIENT_UNITS']).toContain(res.body.error.code);
            } else if (['OPEN', 'PARTIALLY_FILLED'].includes(res.body.order.status)) {
              open.push({ trader, id: res.body.order.id });
            }
          }
        }

        const report = await verifyExchangeInvariants();
        expect(report.problems, `after wave ${wave}`).toEqual([]);

        // Between waves: sometimes "restart the server", sometimes just run startup recovery.
        const roll = random();
        if (roll < 0.5) resetAllMarkets();
        else if (roll < 0.8) {
          const summary = await recoverMarkets();
          expect(summary.halted).toEqual([]);
        }
      }

      expect(await Trade.countDocuments()).toBeGreaterThan(0);

      // Conservation: nothing created, nothing destroyed.
      const wallets = await Wallet.find().lean();
      expect(wallets.reduce((sum, w) => sum + w.availablePaise + w.lockedPaise, 0)).toBe(totalMoney);
      expect(await AssetUnit.countDocuments({ instrumentId: a.instrument._id })).toBe(36);
      expect(await AssetUnit.countDocuments({ instrumentId: b.instrument._id })).toBe(36);
    },
    180_000
  );
});