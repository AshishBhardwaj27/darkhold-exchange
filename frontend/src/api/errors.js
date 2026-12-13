/** The one error type the rest of the app deals with. */
export class ApiError extends Error {
    constructor({ status = 0, code = 'UNKNOWN', message = 'Something went wrong', details, requestId } = {}) {
      super(message);
      this.name = 'ApiError';
      this.status = status;
      this.code = code;
      this.details = details;
      this.requestId = requestId;
    }
  }
  
  /** Turns anything axios throws into an ApiError (the backend's { error: { code, message, ... } } shape). */
  export function toApiError(error) {
    if (error instanceof ApiError) return error;
  
    if (error?.response) {
      const { status, data } = error.response;
      const body = data?.error;
      return new ApiError({
        status,
        code: body?.code ?? 'HTTP_ERROR',
        message: body?.message ?? `The request failed (${status})`,
        details: body?.details,
        requestId: body?.requestId,
      });
    }
    if (error?.code === 'ECONNABORTED') {
      return new ApiError({ code: 'TIMEOUT', message: 'The server took too long to respond. Please try again.' });
    }
    return new ApiError({
      code: 'NETWORK_ERROR',
      message: 'Cannot reach the server. Check your connection and try again.',
    });
  }
  
  /** Validation details from the server -> { fieldName: 'message' } so forms can show them under the right input. */
  export function fieldErrorsOf(error) {
    const fields = {};
    if (!Array.isArray(error?.details)) return fields;
    for (const detail of error.details) {
      if (detail?.field && !fields[detail.field]) fields[detail.field] = detail.message;
    }
    return fields;
  }