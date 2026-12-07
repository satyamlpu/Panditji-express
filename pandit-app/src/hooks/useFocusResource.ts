import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";

export interface FocusResource<T> {
  /** Loaded value, or null while the first load is in flight. */
  data: T | null;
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
  const fetcherRef = useRef(fetcher);
  const fallbackRef = useRef(opts.fallback);
  useEffect(() => {
    fetcherRef.current = fetcher;
    fallbackRef.current = opts.fallback;
  });

  const run = useCallback(async (isActive: () => boolean) => {
    try {
      const d = await fetcherRef.current();
      if (isActive()) setData(d);
    } catch {
      // Don't wipe already-loaded data on a transient refetch failure; only
      // seed the fallback when there is nothing shown yet (first load failed).
      if (isActive()) {
        setData((prev) =>
          prev === null && fallbackRef.current !== undefined
            ? (fallbackRef.current as T)
            : prev,
        );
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

  return { data, reload, setData };
}
