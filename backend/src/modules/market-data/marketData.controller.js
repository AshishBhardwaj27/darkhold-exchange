import * as marketData from './marketData.service.js';

export async function book(req, res) {
  res.json(await marketData.getBookSnapshot(req.validated.params.id, req.validated.query.depth));
}