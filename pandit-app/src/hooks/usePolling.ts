import { useEffect, useRef } from "react";

/**
 * Run `callback` immediately and then repeatedly while `enabled`, leaving
 * `intervalMs` between the *end* of one run and the start of the next.
 *
 * Self-scheduling (recursive `setTimeout`), not a fixed `setInterval`: the next
 * run is armed only after the current one settles. A `setInterval` fires on a
 * fixed clock regardless of whether the previous async cycle finished, so when
 * a cycle takes longer than the interval — common for a request to a slow or
 * cold far-away backend — cycles overlap and in-flight requests pile into a
 * storm (the cause of "extremely slow" + repeated network errors during normal
 * use). Awaiting each cycle before rescheduling removes that overlap entirely.
 *
 * The latest callback is always used without re-arming the timer, so the loop
 * is stable across renders. The callback may be sync or async, and receives an
 * `AbortSignal` that fires when polling stops (unmount / `enabled` → false) so
 * the in-flight cycle's requests are cancelled and it can skip its state writes
 * instead of landing on a gone screen. The next cycle is armed only after the
 * current one settles, so ticks never overlap.
 */
export function usePolling(
  callback: (signal: AbortSignal) => void | Promise<void>,
  intervalMs: number,
  enabled = true,
): void {
  const saved = useRef(callback);
  useEffect(() => {
    saved.current = callback;
  }, [callback]);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();

    const tick = async () => {
      try {
        await saved.current(controller.signal);
      } finally {
        if (!cancelled) timer = setTimeout(tick, intervalMs);
      }
    };

    void tick();
    return () => {
      cancelled = true;
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [intervalMs, enabled]);
}
