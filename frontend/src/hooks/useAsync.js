import { useEffect, useState, useCallback } from 'react';

/**
 * Runs an async function when the component appears and tracks { data, error, loading }.
 * `reload()` runs it again (for "Retry" buttons).
 */
export function useAsync(asyncFn, deps = []) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const [runId, setRunId] = useState(0);

  useEffect(() => {
    let cancelled = false; // ignore the answer if the component left or ran again meanwhile
    asyncFn().then(
      (data) => {
        if (!cancelled) setState({ data, error: null, loading: false });
      },
      (error) => {
        if (!cancelled) setState({ data: null, error, loading: false });
      }
    );
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, runId]);

  const reload = useCallback(() => {
    setState((current) => ({ ...current, loading: true, error: null }));
    setRunId((id) => id + 1);
  }, []);

  return { ...state, reload };
}