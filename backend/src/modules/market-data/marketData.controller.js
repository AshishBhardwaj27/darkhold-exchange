import * as marketData from './marketData.service.js';

export async function book(req, res) {
  res.json(await marketData.getBookSnapshot(req.validated.params.id, req.validated.query.depth));
}

export async function depth(req, res) {
  res.json(await marketData.getDepth(req.validated.params.id, req.validated.query.levels));
}

export async function ticker(req, res) {
  res.json(await marketData.getTicker(req.validated.params.id));
}

export async function trades(req, res) {
  res.json(await marketData.getRecentTrades(req.validated.params.id, req.validated.query));
}

export async function summary(req, res) {
  res.json(await marketData.getMarketSummaries());
}