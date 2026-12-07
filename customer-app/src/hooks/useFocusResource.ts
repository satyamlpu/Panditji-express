import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, type AppStateStatus } from "react-native";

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
 * The fetcher receives an `AbortSignal` that fires when focus is lost or the
 * screen unmounts, so in-flight requests are actually cancelled (not merely
 * ignored) — threaded into `api.get(path, { signal })` at the call site. A
 * fetcher that ignores the signal still works; its result is just dropped by
 * the staleness guard below rather than cancelled on the wire.
 *
 * Staleness guard: every load takes a monotonically increasing id; only the
 * newest load may commit. This stops a slow earlier response (e.g. a focus load
 * on a cold backend) from overwriting a newer one (a pull-to-refresh or a
 * foreground-resume refetch) that already landed.
 *
 * Foreground-resume: while focused, a return to the foreground (AppState →
 * "active") triggers a fresh load, so data the user left behind is refreshed on
 * resume and a request that failed while backgrounded recovers automatically
 * when connectivity returns — without ever wiping the last good content.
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
  const [error, setError] = useState(false);
  const fetcherRef = useRef(fetcher);
  const fallbackRef = useRef(opts.fallback);
  // Monotonic load id. Each load captures its value; only the load whose id is
  // still the latest may commit its result — the staleness guard.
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
        if (isCurrent()) {
          setData(d);
          setError(false);
        }
      } catch {
        // An abort (focus lost / unmount) or a superseded load is intentional —
        // never surface it as an error or disturb the displayed data.
        if (signal.aborted || !isCurrent()) return;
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
    })();
  }, []);

  useFocusEffect(
    useCallback(() => {
      const controller = new AbortController();
      let active = true;
      void run(controller.signal, () => active);
      // While this screen is focused, refetch on return to the foreground so
      // stale data refreshes and a load that failed in the background recovers.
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
    // Pull-to-refresh: its own controller, and (via the shared seq) it
    // supersedes any in-flight focus load so the newest data wins.
    const controller = new AbortController();
    return run(controller.signal, () => true);
  }, [run]);

  return { data, error, reload, setData };
}
