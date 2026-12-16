import { describe, it, expect, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useIdempotentAction } from './useIdempotentAction.js';
import { ApiError } from '../api/errors.js';

const confirmNow = async (result) => {
  let outcome;
  await act(async () => {
    outcome = await result.current.confirm();
  });
  return outcome;
};

describe('useIdempotentAction', () => {
  it('opens a review with a request key, performs the action on confirm, then closes', async () => {
    const perform = vi.fn().mockResolvedValue('done');
    const { result } = renderHook(() => useIdempotentAction(perform));

    act(() => result.current.begin(500));
    expect(result.current.review.payload).toBe(500);
    expect(typeof result.current.review.key).toBe('string');

    const outcome = await confirmNow(result);
    expect(outcome).toEqual({ ok: true, result: 'done' });
    expect(perform).toHaveBeenCalledWith(500, expect.any(String));
    expect(result.current.review).toBeNull();
  });

  it('each new review gets a new key', () => {
    const { result } = renderHook(() => useIdempotentAction(vi.fn()));
    act(() => result.current.begin(1));
    const first = result.current.review.key;
    act(() => result.current.begin(1));
    expect(result.current.review.key).not.toBe(first);
  });

  it('after a network error the review stays open and a retry uses the same key', async () => {
    const perform = vi
      .fn()
      .mockRejectedValueOnce(new ApiError({ code: 'NETWORK_ERROR', message: 'Cannot reach the server.' }))
      .mockResolvedValueOnce('ok');
    const { result } = renderHook(() => useIdempotentAction(perform));

    act(() => result.current.begin(500));
    const first = await confirmNow(result);
    expect(first.ok).toBe(false);
    expect(result.current.review).not.toBeNull();
    expect(result.current.retryMessage).toContain('safe to try again');

    const second = await confirmNow(result);
    expect(second.ok).toBe(true);
    expect(perform.mock.calls[1][1]).toBe(perform.mock.calls[0][1]);
  });

  it('any other error closes the review and keeps the message', async () => {
    const perform = vi.fn().mockRejectedValue(new ApiError({ status: 422, code: 'INSUFFICIENT_FUNDS', message: 'Insufficient funds' }));
    const { result } = renderHook(() => useIdempotentAction(perform));

    act(() => result.current.begin(500));
    await confirmNow(result);

    expect(result.current.review).toBeNull();
    expect(result.current.failure).toBe('Insufficient funds');
  });
});