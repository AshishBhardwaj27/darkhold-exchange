import { rateLimit } from 'express-rate-limit';
import { env } from '../config/env.js';
import { AppError } from '../utils/AppError.js';

export function createRateLimiter({
  windowSeconds,
  limit,
  message = 'Too many requests, please try again later',
}) {
  return rateLimit({
    windowMs: windowSeconds * 1000,
    limit,
    standardHeaders: true, // RateLimit-* headers
    legacyHeaders: false,
    // Hand the error to our central handler so the response has our standard shape.
    handler: (req, res, next) => next(AppError.tooManyRequests(message)),
  });
}

export const globalRateLimiter = createRateLimiter({
  windowSeconds: env.RATE_LIMIT_WINDOW_SECONDS,
  limit: env.RATE_LIMIT_MAX,
});

// Much stricter: protects login and registration from password guessing.
export const authRateLimiter = createRateLimiter({
  windowSeconds: env.AUTH_RATE_LIMIT_WINDOW_SECONDS,
  limit: env.AUTH_RATE_LIMIT_MAX,
  message: 'Too many attempts, please try again later',
});