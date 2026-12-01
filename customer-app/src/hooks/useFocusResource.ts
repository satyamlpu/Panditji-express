import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";

export interface FocusResource<T> {
  /** Loaded value, or null while the first load is in flight. */
  data: T | null;
  /**
   * True when the most recent load failed. With `fallback` set the data is still
   * populated with it, so a screen can distinguish a genuine error (offer retry)
   * from a legitimately empty result (show an empty state).
   */
  error: boolean;
  /** Re-run the fetcher (used by pull-to-refresh). */
  reload: () => Promise<void>;
  setData: React.Dispatch<React.SetStateAction<T | null>>;
}

/**
 * Load a value every time the screen gains focus (tab/stack navigation),
 * dropping stale in-flight results when focus is lost.
 *
 * `fallback` is applied on error — list screens pass `[]` so a failed fetch
 * renders an empty state instead of spinning forever; detail screens omit it
 * and keep the last good value. The fetcher and fallback are read through refs
 * so the focus effect keeps a stable, lint-clean dependency list.
 */
export function useFocusResource<T>(
  fetcher: () => Promise<T>,
  opts: { fallback?: T } = {},
): FocusResource<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState(false);
  const fetcherRef = useRef(fetcher);
  const fallbackRef = useRef(opts.fallback);
  useEffect(() => {
    fetcherRef.current = fetcher;
    fallbackRef.current = opts.fallback;
  });

  const run = useCallback(async (isActive: () => boolean) => {
    try {
      const d = await fetcherRef.current();
      if (isActive()) {
        setData(d);
        setError(false);
      }
    } catch {
      if (isActive()) {
        setError(true);
        if (fallbackRef.current !== undefined) setData(fallbackRef.current);
      }
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      void run(() => active);
      return () => {
        active = false;
      };
    }, [run]),
  );

  const reload = useCallback(() => run(() => true), [run]);

  return { data, error, reload, setData };
}
