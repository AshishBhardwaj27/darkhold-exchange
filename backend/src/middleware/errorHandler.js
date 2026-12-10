import { AppError } from '../utils/AppError.js';
import { logger } from '../config/logger.js';

// Turns known library errors into AppErrors. Returns null for anything unexpected.
function toAppError(err) {
  if (err instanceof AppError) return err;

  // express.json() problems
  if (err?.type === 'entity.parse.failed') {
    return new AppError(400, 'INVALID_JSON', 'Request body is not valid JSON');
  }
  if (err?.type === 'entity.too.large') {
    return new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large');
  }

  // Mongoose / MongoDB problems
  if (err?.name === 'CastError') {
    return new AppError(400, 'INVALID_ID', `Invalid value for "${err.path}"`);
  }
  if (err?.name === 'ValidationError' && err.errors) {
    const details = Object.values(err.errors).map((e) => ({ field: e.path, message: e.message }));
    return AppError.validation(details);
  }
  if (err?.code === 11000) {
    return AppError.conflict('A record with this value already exists', 'DUPLICATE_KEY');
  }

  // Any other 4xx raised by a library (bad charset, aborted request, ...)
  if (Number.isInteger(err?.status) && err.status >= 400 && err.status < 500) {
    return new AppError(err.status, 'BAD_REQUEST', 'Bad request');
  }
  return null;
}

export function notFoundHandler(req, res, next) {
  next(AppError.notFound(`Route ${req.method} ${req.originalUrl} not found`));
}

// Express recognises error handlers by their 4 parameters. Keep all four!
export function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);

  const known = toAppError(err);
  const appError = known ?? new AppError(500, 'INTERNAL_ERROR', 'Something went wrong on our side');

  if (appError.statusCode >= 500) {
    // The real cause goes to the logs only, never to the client.
    (req.log ?? logger).error({ err }, 'Unhandled error');
  }

  res.status(appError.statusCode).json({
    error: {
      code: appError.code,
      message: appError.message,
      ...(appError.details && { details: appError.details }),
      requestId: req.id,
    },
  });
}