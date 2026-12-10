export const ENGINE_ERROR = Object.freeze({
    INVALID_ORDER: 'INVALID_ORDER',
    DUPLICATE_ORDER: 'DUPLICATE_ORDER',
    ORDER_NOT_FOUND: 'ORDER_NOT_FOUND',
    WRONG_INSTRUMENT: 'WRONG_INSTRUMENT',
    UNKNOWN_INSTRUMENT: 'UNKNOWN_INSTRUMENT',
    DUPLICATE_INSTRUMENT: 'DUPLICATE_INSTRUMENT',
  });
  
  // The engine has its own error type so it never depends on the web layer.
  // Later, the orders service will translate these into HTTP errors.
  export class EngineError extends Error {
    constructor(code, message, details = {}) {
      super(message);
      this.name = 'EngineError';
      this.code = code;
      this.details = details;
    }
  }