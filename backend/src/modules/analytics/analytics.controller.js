import * as analytics from './analytics.service.js';
import { getVolumeStats } from './analytics.volume.js';

export async function rejections(req, res) {
  res.json(await analytics.getRejectionStats(req.validated.query));
}

export async function volume(req, res) {
  res.json(await getVolumeStats(req.validated.query));
}