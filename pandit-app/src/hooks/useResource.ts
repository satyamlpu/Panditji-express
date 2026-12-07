import { useCallback, useEffect, useRef, useState } from "react";

export interface Resource<T> {
  /** The loaded value, or null while the first load is in flight. */
  data: T | null;
  /** True when the load failed. */
  error: boolean;
  /** Re-run the fetcher (e.g. a retry button or after a mutation). */
  reload: () => Promise<void>;
  /** Imperatively replace the data (e.g. after a local optimistic update). */
  setData: React.Dispatch<React.SetStateAction<T | null>>;
}

/**
 * Load a value once when the screen mounts.
 *
 * Replaces the hand-rolled `useState + useEffect + load + error` boilerplate
 * that every detail/form screen repeated. The fetcher receives an `AbortSignal`
 * that fires on unmount, so an in-flight request is cancelled (and its result
 * dropped) rather than setting state after the component is gone. A monotonic
 * load id guards against a slow first load overwriting a newer `reload()`.
 *
 * `onLoad` (optional) runs after each successful load — used to seed editable
 * form fields from the fetched value. Both callbacks are read through refs so
 * the mount effect never needs them in its dependency list.
 */
export function useResource<T>(
  fetcher: (signal: AbortSignal) => Promise<T>,
  onLoad?: (data: T) => void,
): Resource<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState(false);
  const fetcherRef = useRef(fetcher);
  const onLoadRef = useRef(onLoad);
  const seqRef = useRef(0);
  useEffect(() => {
    fetcherRef.current = fetcher;
    onLoadRef.current = onLoad;
  });

  const run = useCallback((signal: AbortSignal, isActive: () => boolean) => {
    const myId = ++seqRef.current;
    const isCurrent = () => isActive() && myId === seqRef.current;
    return (async () => {
      try {
        const d = await fetcherRef.current(signal);
        if (isCurrent()) {
          setData(d);
          setError(false);
          onLoadRef.current?.(d);
        }
      } catch {
        if (signal.aborted || !isCurrent()) return;
        setError(true);
      }
    })();
  }, []);

  const reload = useCallback(async () => {
    setError(false);
    const controller = new AbortController();
    await run(controller.signal, () => true);
  }, [run]);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    void run(controller.signal, () => active);
    return () => {
      active = false;
      controller.abort();
    };
  }, [run]);

  return { data, error, reload, setData };
}
