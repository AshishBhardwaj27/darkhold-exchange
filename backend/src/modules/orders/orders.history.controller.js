import * as history from './orders.history.service.js';

export async function listOrders(req, res) {
  res.json(await history.listMyOrders(req.user.id, req.validated.query));
}

export async function listMyTrades(req, res) {
  res.json(await history.listMyTrades(req.user.id, req.validated.query));
}