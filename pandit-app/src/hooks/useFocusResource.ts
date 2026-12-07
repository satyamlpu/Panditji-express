import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, type AppStateStatus } from "react-native";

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
 * The fetcher receives an `AbortSignal` that fires when focus is lost or the
 * screen unmounts, so in-flight requests are actually cancelled (not merely
 * ignored) — threaded into `api.get(path, { signal })` at the call site. A
 * fetcher that ignores the signal still works; its result is just dropped by
 * the staleness guard below rather than cancelled on the wire.
 *
 * Staleness guard: every load takes a monotonically increasing id; only the
 * newest load may commit, so a slow earlier response never overwrites a newer
 * one (a pull-to-refresh or a foreground-resume refetch) that already landed.
 *
 * Foreground-resume: while focused, a return to the foreground (AppState →
 * "active") triggers a fresh load, so data refreshes on resume and a request
 * that failed while backgrounded recovers when connectivity returns — without
 * ever wiping the last good content.
 *
 * `fallback` is applied on error — list screens pass `[]` so a failed fetch
 * renders an empty state instead of spinning forever; detail screens omit it
 * and keep the last good value. The fetcher and fallback are read through refs
 * so the focus effect keeps a stable, lint-clean dependency list.
 */
export function useFocusResource<T>(
  fetcher: (signal: AbortSignal) => Promise<T>,
  opts: { fallback?: T } = {},
): FocusResource<T> {
  const [data, setData] = useState<T | null>(null);
  const fetcherRef = useRef(fetcher);
  const fallbackRef = useRef(opts.fallback);
  const seqRef = useRef(0);
  useEffect(() => {
    fetcherRef.current = fetcher;
    fallbackRef.current = opts.fallback;
  });

  const run = useCallback((signal: AbortSignal, isActive: () => boolean) => {
    const myId = ++seqRef.current;
    const isCurrent = () => isActive() && myId === seqRef.current;
    return (async () => {
      try {
        const d = await fetcherRef.current(signal);
        if (isCurrent()) setData(d);
      } catch {
        // An abort (focus lost / unmount) or a superseded load is intentional.
        if (signal.aborted || !isCurrent()) return;
        // Don't wipe already-loaded data on a transient refetch failure; only
        // seed the fallback when there is nothing shown yet (first load failed).
        setData((prev) =>
          prev === null && fallbackRef.current !== undefined
            ? (fallbackRef.current as T)
            : prev,
        );
      }
    })();
  }, []);

  useFocusEffect(
    useCallback(() => {
      const controller = new AbortController();
      let active = true;
      void run(controller.signal, () => active);
      const sub = AppState.addEventListener("change", (s: AppStateStatus) => {
        if (s === "active" && active) void run(controller.signal, () => active);
      });
      return () => {
        active = false;
        sub.remove();
        controller.abort();
      };
    }, [run]),
  );

  const reload = useCallback(() => {
    const controller = new AbortController();
    return run(controller.signal, () => true);
  }, [run]);

  return { data, reload, setData };
}
