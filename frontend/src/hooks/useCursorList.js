import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * A list loaded page by page from a cursor-paginated endpoint.
 * `fetchPage(cursor)` must return { items, nextCursor }. reload() refetches page one WITHOUT a loading flicker.
 * To start over with different filters, remount the component that uses this hook (give it a new `key`).
 */
export function useCursorList(fetchPage) {
  const [state, setState] = useState({ items: [], nextCursor: null, loading: true, loadingMore: false, error: null });
  const [runId, setRunId] = useState(0);
  const latest = useRef(state);
  const fetcher = useRef(fetchPage);

  useEffect(() => {
    latest.current = state;
    fetcher.current = fetchPage;
  });

  useEffect(() => {
    let cancelled = false;
    fetcher.current(null).then(
      (page) => {
        if (!cancelled) setState({ items: page.items, nextCursor: page.nextCursor, loading: false, loadingMore: false, error: null });
      },
      (error) => {
        if (!cancelled) setState((current) => ({ ...current, loading: false, error }));
      }
    );
    return () => {
      cancelled = true;
    };
  }, [runId]);

  const reload = useCallback(() => setRunId((n) => n + 1), []);

  const loadMore = useCallback(async () => {
    const { nextCursor } = latest.current;
    if (nextCursor === null || nextCursor === undefined) return;
    setState((current) => ({ ...current, loadingMore: true }));
    try {
      const page = await fetcher.current(nextCursor);
      setState((current) => ({
        ...current,
        items: [...current.items, ...page.items],
        nextCursor: page.nextCursor,
        loadingMore: false,
      }));
    } catch (error) {
      setState((current) => ({ ...current, loadingMore: false, error }));
    }
  }, []);

  return { ...state, reload, loadMore };
}