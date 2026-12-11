import { createHash } from 'node:crypto';
import { AppError } from '../utils/AppError.js';

const KEY_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;

/**
 * Requires an Idempotency-Key header. Place it AFTER validate(), because the
 * fingerprint includes the cleaned request body.
 */
export function requireIdempotencyKey(req, res, next) {
  const key = req.get('idempotency-key');
  if (!key) {
    return next(
      AppError.badRequest(
        'The Idempotency-Key header is required for this request',
        'IDEMPOTENCY_KEY_REQUIRED'
      )
    );
  }
  if (!KEY_PATTERN.test(key)) {
    return next(
      AppError.badRequest(
        'Idempotency-Key must be 8-128 characters: letters, digits, "-" or "_" (a UUID works well)',
        'IDEMPOTENCY_KEY_INVALID'
      )
    );
  }

  const route = `${req.method} ${req.baseUrl}${req.path}`;
  const fingerprint = JSON.stringify({ route, body: req.validated?.body ?? null });
  req.idempotency = {
    key,
    route,
    requestHash: createHash('sha256').update(fingerprint).digest('hex'),
  };
  next();
}