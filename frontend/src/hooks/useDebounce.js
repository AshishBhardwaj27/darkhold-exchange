import { useCallback, useEffect, useRef, useState } from 'react';

/** A value that only changes after `delay` ms without changing (for search boxes). */
export function useDebouncedValue(value, delay = 300) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

/** A function that waits until calls stop for `delay` ms (so a burst of events causes one refresh). */
export function useDebouncedCallback(callback, delay = 300) {
  const latest = useRef(callback);
  const timer = useRef(null);

  useEffect(() => {
    latest.current = callback;
  });
  useEffect(() => () => clearTimeout(timer.current), []);

  return useCallback(
    (...args) => {
      clearTimeout(timer.current);
      timer.current = setTimeout(() => latest.current(...args), delay);
    },
    [delay]
  );
}