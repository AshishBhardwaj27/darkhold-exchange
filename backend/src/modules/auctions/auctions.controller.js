import * as service from './auctions.service.js';
import { requestContext } from '../../utils/requestContext.js';

function send(res, outcome) {
  if (outcome.replayed) res.set('Idempotent-Replayed', 'true');
  res.status(outcome.status).json(outcome.body);
}

export async function create(req, res) {
  send(
    res,
    await service.createAuction({
      userId: req.user.id,
      body: req.validated.body,
      idempotency: req.idempotency,
      context: requestContext(req),
    })
  );
}

export async function accept(req, res) {
  send(
    res,
    await service.acceptAuction({
      userId: req.user.id,
      auctionId: req.validated.params.id,
      idempotency: req.idempotency,
      context: requestContext(req),
    })
  );
}

export async function cancel(req, res) {
  res.json(await service.cancelAuction({ userId: req.user.id, auctionId: req.validated.params.id, context: requestContext(req) }));
}

export async function list(req, res) {
  res.json(await service.listAuctions(req.validated.query));
}

export async function listMine(req, res) {
  res.json(await service.listMyAuctions(req.user.id, req.validated.query));
}

export async function getOne(req, res) {
  res.json(await service.getAuction(req.validated.params.id));
}