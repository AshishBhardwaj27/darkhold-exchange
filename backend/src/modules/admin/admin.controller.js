import * as catalog from '../assets/catalog.service.js';
import * as units from '../assets/units.service.js';
import * as adminService from './admin.service.js';
import * as analytics from '../analytics/analytics.service.js';
import { assertMarketConsistent, getMarketInvariants, rebuildMarket as rebuild } from '../orders/recovery.js';
import { publishMarketStatus } from '../market-data/marketEvents.js';
import { INSTRUMENT_STATUS } from '../assets/assets.constants.js';
import { requestContext } from '../../utils/requestContext.js';

const actorOf = (req) => ({ id: req.user.id, context: requestContext(req) });

export async function createCategory(req, res) {
  res.status(201).json({ category: await catalog.createCategory(req.validated.body, actorOf(req)) });
}

export async function updateCategory(req, res) {
  res.json({
    category: await catalog.updateCategory(req.validated.params.id, req.validated.body, actorOf(req)),
  });
}

export async function createInstrument(req, res) {
  res.status(201).json({ instrument: await catalog.createInstrument(req.validated.body, actorOf(req)) });
}

export async function updateInstrument(req, res) {
  res.json({
    instrument: await catalog.updateInstrument(req.validated.params.id, req.validated.body, actorOf(req)),
  });
}

export async function haltMarket(req, res) {
  const instrument = await catalog.setInstrumentStatus(req.validated.params.id, INSTRUMENT_STATUS.HALTED, actorOf(req));
  publishMarketStatus(instrument.id, instrument.status);
  res.json({ instrument });
}

export async function resumeMarket(req, res) {
  // A market that fails its consistency checks must not be re-opened.
  await assertMarketConsistent(req.validated.params.id);
  const instrument = await catalog.setInstrumentStatus(req.validated.params.id, INSTRUMENT_STATUS.ACTIVE, actorOf(req));
  publishMarketStatus(instrument.id, instrument.status);
  res.json({ instrument });
}

export async function marketInvariants(req, res) {
  res.json(await getMarketInvariants(req.validated.params.id));
}

export async function rebuildMarket(req, res) {
  res.json(await rebuild(req.validated.params.id));
}

export async function grantUnits(req, res) {
  const outcome = await units.grantUnits({
    instrumentId: req.validated.params.id,
    userId: req.validated.body.userId,
    quantity: req.validated.body.quantity,
    actor: actorOf(req),
    idempotency: req.idempotency,
  });
  if (outcome.replayed) res.set('Idempotent-Replayed', 'true');
  res.status(outcome.status).json(outcome.body);
}

export async function listUsers(req, res) {
  res.json(await adminService.listUsers(req.validated.query));
}

export async function setUserStatus(req, res) {
  res.json({
    user: await adminService.setUserStatus({
      targetId: req.validated.params.id,
      status: req.validated.body.status,
      actor: actorOf(req),
    }),
  });
}

export async function listAuditLogs(req, res) {
  res.json(await adminService.listAuditLogs(req.validated.query));
}

export async function ledgerIntegrity(req, res) {
  res.json(await adminService.getLedgerIntegrity());
}

export async function listRejectedOrders(req, res) {
  res.json(await analytics.listRejectedOrders(req.validated.query));
}