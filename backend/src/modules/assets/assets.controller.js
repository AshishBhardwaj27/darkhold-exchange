import * as catalog from './catalog.service.js';
import * as units from './units.service.js';

export async function listCategories(req, res) {
  res.json({ items: await catalog.listCategories() });
}

export async function listInstruments(req, res) {
  res.json(await catalog.listInstruments(req.validated.query));
}

export async function getInstrument(req, res) {
  res.json({ instrument: await catalog.getInstrument(req.validated.params.id) });
}

export async function getPortfolio(req, res) {
  res.json(await units.getPortfolio(req.user.id));
}

export async function listMyUnits(req, res) {
  res.json(await units.listMyUnits(req.user.id, req.validated.query));
}