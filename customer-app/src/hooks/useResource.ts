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
 * that every detail/form screen repeated. The in-flight result is dropped if
 * the component unmounts first, so there is no "set state after unmount" leak.
 *
 * `onLoad` (optional) runs after each successful load — used to seed editable
 * form fields from the fetched value. Both callbacks are read through refs so
 * the mount effect never needs them in its dependency list.
 */
export function useResource<T>(fetcher: () => Promise<T>, onLoad?: (data: T) => void): Resource<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState(false);
  const fetcherRef = useRef(fetcher);
  const onLoadRef = useRef(onLoad);
  useEffect(() => {
    fetcherRef.current = fetcher;
    onLoadRef.current = onLoad;
  });

  const reload = useCallback(async () => {
    setError(false);
    try {
      const d = await fetcherRef.current();
      setData(d);
      onLoadRef.current?.(d);
    } catch {
      setError(true);
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const d = await fetcherRef.current();
        if (active) {
          setData(d);
          onLoadRef.current?.(d);
        }
      } catch {
        if (active) setError(true);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  return { data, error, reload, setData };
}
