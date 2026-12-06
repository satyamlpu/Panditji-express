import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";

export interface FocusResource<T> {
  /** Loaded value, or null while the first load is in flight. */
  data: T | null;
  /**
   * True when the most recent load failed. On failure, already-loaded `data` is
   * kept (never wiped), so a screen can show a non-destructive retry affordance
   * over the last good content. `data` is only seeded from `fallback` when the
   * very first load fails (nothing to show yet) — that is the only case a screen
   * should escalate to a full-screen error.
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
        // Do NOT wipe already-loaded data on a transient refetch failure (e.g.
        // a tab re-focus hitting a slow/cold backend). Overwriting a populated
        // list with the fallback `[]` is what flipped a good screen to a
        // full-screen "Something went wrong". Only seed the fallback when there
        // is genuinely nothing shown yet (the first load failed).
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

  return { data, error, reload, setData };
}
