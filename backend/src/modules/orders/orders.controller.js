import * as ordersService from './orders.service.js';

export async function place(req, res) {
  const outcome = await ordersService.placeOrder({
    userId: req.user.id,
    body: req.validated.body,
    idempotency: req.idempotency,
  });
  if (outcome.replayed) res.set('Idempotent-Replayed', 'true');
  res.status(outcome.status).json(outcome.body);
}

export async function getOne(req, res) {
  res.json(await ordersService.getMyOrder(req.user.id, req.validated.params.id));
}