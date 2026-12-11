import * as analytics from './analytics.service.js';

export async function rejections(req, res) {
  res.json(await analytics.getRejectionStats(req.validated.query));
}