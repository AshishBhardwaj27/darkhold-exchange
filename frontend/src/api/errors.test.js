import { describe, it, expect } from 'vitest';
import { ApiError, toApiError, fieldErrorsOf } from './errors.js';

describe('toApiError', () => {
  it('reads the backend error shape', () => {
    const error = toApiError({
      response: {
        status: 409,
        data: { error: { code: 'EMAIL_TAKEN', message: 'Taken', requestId: 'r-1', details: [{ field: 'email', message: 'x' }] } },
      },
    });
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 409, code: 'EMAIL_TAKEN', message: 'Taken', requestId: 'r-1' });
  });

  it('copes with a response that is not in our format', () => {
    const error = toApiError({ response: { status: 502, data: '<html>Bad gateway</html>' } });
    expect(error).toMatchObject({ status: 502, code: 'HTTP_ERROR', message: 'The request failed (502)' });
  });

  it('describes timeouts and network failures in plain words', () => {
    expect(toApiError({ code: 'ECONNABORTED' })).toMatchObject({ code: 'TIMEOUT' });
    const offline = toApiError(new Error('Network Error'));
    expect(offline).toMatchObject({ status: 0, code: 'NETWORK_ERROR' });
    expect(offline.message).toContain('Cannot reach the server');
  });

  it('passes an ApiError through unchanged', () => {
    const original = new ApiError({ code: 'X' });
    expect(toApiError(original)).toBe(original);
  });
});

describe('fieldErrorsOf', () => {
  it('maps validation details to field messages (first message wins)', () => {
    const error = new ApiError({
      details: [
        { location: 'body', field: 'password', message: 'too short' },
        { location: 'body', field: 'password', message: 'needs a number' },
        { location: 'body', field: 'email', message: 'invalid' },
      ],
    });
    expect(fieldErrorsOf(error)).toEqual({ password: 'too short', email: 'invalid' });
  });

  it('returns an empty object when there are no details', () => {
    expect(fieldErrorsOf(new ApiError({}))).toEqual({});
  });
});