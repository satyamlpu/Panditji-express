import { useEffect, useRef } from "react";

/**
 * Run `callback` immediately and then every `intervalMs` while `enabled`.
 *
 * Centralizes the `setInterval` + cleanup pattern the live-tracking screens
 * repeated. The latest callback is always used without re-arming the timer, so
 * the interval is stable across renders.
 */
export function usePolling(callback: () => void, intervalMs: number, enabled = true): void {
  const saved = useRef(callback);
  useEffect(() => {
    saved.current = callback;
  }, [callback]);

  useEffect(() => {
    if (!enabled) return;
    saved.current();
    const id = setInterval(() => saved.current(), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs, enabled]);
}
