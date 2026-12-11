/**
 * An error we throw on purpose. It carries the HTTP status and a stable,
 * machine-readable `code` that the frontend can switch on.
 */
export class AppError extends Error {
    constructor(statusCode, code, message, details) {
      super(message);
      this.name = 'AppError';
      this.statusCode = statusCode;
      this.code = code;
      this.details = details;
    }
  
    static badRequest(message, code = 'BAD_REQUEST', details) {
      return new AppError(400, code, message, details);
    }
  
    static validation(details) {
      return new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', details);
    }
  
    static unauthorized(message = 'Authentication required', code = 'UNAUTHORIZED') {
      return new AppError(401, code, message);
    }
  
    static forbidden(message = 'You do not have permission to do that', code = 'FORBIDDEN') {
      return new AppError(403, code, message);
    }
  
    static notFound(message = 'Resource not found', code = 'NOT_FOUND') {
      return new AppError(404, code, message);
    }
  
    static conflict(message, code = 'CONFLICT', details) {
      return new AppError(409, code, message, details);
    }
  
    static tooManyRequests(message = 'Too many requests', code = 'RATE_LIMITED') {
      return new AppError(429, code, message);
    }
    static unprocessable(message, code = 'UNPROCESSABLE', details) {
      return new AppError(422, code, message, details);
    }
  }