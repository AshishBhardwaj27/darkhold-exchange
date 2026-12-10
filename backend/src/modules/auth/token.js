import jwt from 'jsonwebtoken';
import { env } from '../../config/env.js';
import { AppError } from '../../utils/AppError.js';

/** Token contents: sub = user id, tv = tokenVersion. Role is deliberately NOT included. */
export function signAccessToken(user) {
  return jwt.sign({ tv: user.tokenVersion }, env.JWT_SECRET, {
    algorithm: 'HS256',
    subject: String(user._id),
    expiresIn: env.JWT_EXPIRES_IN,
  });
}

export function verifyAccessToken(token) {
  try {
    // Pinning the algorithm blocks "alg: none" and algorithm-confusion attacks.
    const payload = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] });
    if (typeof payload !== 'object' || typeof payload.sub !== 'string' || !Number.isInteger(payload.tv)) {
      throw AppError.unauthorized('Invalid token', 'INVALID_TOKEN');
    }
    return payload;
  } catch (err) {
    if (err instanceof AppError) throw err;
    if (err?.name === 'TokenExpiredError') {
      throw AppError.unauthorized('Token has expired', 'TOKEN_EXPIRED');
    }
    throw AppError.unauthorized('Invalid token', 'INVALID_TOKEN');
  }
}