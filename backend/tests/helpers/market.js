import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createCategoryDirect, createInstrumentDirect, createUnitsDirect } from './catalog.js';
import { createFundedUser, balancesOf } from './wallet.js';
import { tokenFor, bearer } from './auth.js';
import { AssetUnit } from '../../src/modules/assets/assetUnit.model.js';
import { UNIT_STATUS } from '../../src/modules/assets/assets.constants.js';

export { balancesOf };

/** A market: face value ₹2,000 with the default 1.2x collar means prices up to ₹2,400. */
export async function createMarket({ faceValuePaise = 200_000, maxResaleBps = 12_000 } = {}) {
  const category = await createCategoryDirect({ maxResaleBps });
  const instrument = await createInstrumentDirect({ category, faceValuePaise });
  return { category, instrument };
}

/** A user with a funded wallet and (optionally) tickets of one instrument. */
export async function createTrader({ funds = 0, units = 0, instrument } = {}) {
  const user = await createFundedUser(funds);
  if (units > 0) await createUnitsDirect(instrument, user, units);
  return { user, headers: bearer(tokenFor(user)) };
}

export const orderBody = (instrument, side, type, quantity, pricePaise) => ({
  instrumentId: String(instrument._id),
  side,
  type,
  quantity,
  ...(pricePaise !== undefined && { pricePaise }),
});
export const sellLimit = (instrument, pricePaise, quantity) => orderBody(instrument, 'SELL', 'LIMIT', quantity, pricePaise);
export const buyLimit = (instrument, pricePaise, quantity) => orderBody(instrument, 'BUY', 'LIMIT', quantity, pricePaise);
export const marketBuy = (instrument, quantity) => orderBody(instrument, 'BUY', 'MARKET', quantity);
export const marketSell = (instrument, quantity) => orderBody(instrument, 'SELL', 'MARKET', quantity);

export function makeClient(app) {
  return {
    place: (trader, body, key = randomUUID()) =>
      request(app).post('/api/v1/orders').set(trader.headers).set('Idempotency-Key', key).send(body),
    get: (trader, orderId) => request(app).get(`/api/v1/orders/${orderId}`).set(trader.headers),
    cancel: (trader, orderId) => request(app).delete(`/api/v1/orders/${orderId}`).set(trader.headers),
  };
}

export async function unitCounts(instrument, user) {
  const units = await AssetUnit.find({ instrumentId: instrument._id, ownerId: user._id }).lean();
  return {
    owned: units.filter((u) => u.status === UNIT_STATUS.OWNED).length,
    locked: units.filter((u) => u.status === UNIT_STATUS.LOCKED_ORDER).length,
  };
}