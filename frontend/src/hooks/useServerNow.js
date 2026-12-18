import { useEffect, useRef, useState } from 'react';

/** The current SERVER time in ms, refreshed every `stepMs`. `offsetMs` is how far the server's clock is ahead of ours. */
export function useServerNow(offsetMs, stepMs = 1000) {
  const offset = useRef(offsetMs);
  const [now, setNow] = useState(() => Date.now() + offsetMs);

  useEffect(() => {
    offset.current = offsetMs;
    setNow(Date.now() + offsetMs);
  }, [offsetMs]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now() + offset.current), stepMs);
    return () => clearInterval(timer);
  }, [stepMs]);

  return now;
}
