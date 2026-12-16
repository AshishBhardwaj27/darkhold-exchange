import { useCallback, useState } from 'react';
import { newIdempotencyKey } from '../utils/idempotency.js';

// After these errors we cannot know whether the server got the request, so a retry must reuse the SAME key.
const RETRY_SAFE_CODES = new Set(['NETWORK_ERROR', 'TIMEOUT']);

/**
 * "Review, then confirm" for something that moves money. begin(payload) opens the review with a fresh key;
 * confirm() calls perform(payload, key) and resolves to { ok, result } or { ok: false, error }.
 * A network failure keeps the review open (same key); any other failure closes it and sets `failure`.
 */
export function useIdempotentAction(perform) {
  const [review, setReview] = useState(null); // { payload, key } while the dialog is open
  const [submitting, setSubmitting] = useState(false);
  const [retryMessage, setRetryMessage] = useState('');
  const [failure, setFailure] = useState('');

  const begin = useCallback((payload) => {
    setFailure('');
    setRetryMessage('');
    setReview({ payload, key: newIdempotencyKey() });
  }, []);

  const cancel = useCallback(() => setReview(null), []);

  const confirm = useCallback(async () => {
    setSubmitting(true);
    setRetryMessage('');
    try {
      const result = await perform(review.payload, review.key);
      setReview(null);
      return { ok: true, result };
    } catch (error) {
      if (RETRY_SAFE_CODES.has(error.code)) {
        setRetryMessage(`${error.message} It is safe to try again: the same request key is reused, so it cannot happen twice.`);
      } else {
        setReview(null);
        setFailure(error.message);
      }
      return { ok: false, error };
    } finally {
      setSubmitting(false);
    }
  }, [perform, review]);

  return { review, submitting, retryMessage, failure, begin, cancel, confirm };
}