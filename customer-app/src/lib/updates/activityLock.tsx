/**
 * Activity lock — the mechanism that defers OTA reloads and update/maintenance
 * prompts while the user is in the middle of something that must not be
 * interrupted (payment checkout, booking creation, an active booking/offer,
 * navigation, an ongoing puja, live tracking, or an auth transaction).
 *
 * A screen marks itself protected by calling `useActivityLock(KEY, isActive)`;
 * the lock is reference-counted so overlapping/re-entrant activities are safe,
 * and it is always released on unmount (so a crash mid-flow can't wedge updates
 * off forever). The update layer reads `useIsLocked()` and shows nothing while
 * any lock is held, applying deferred work only at the next safe boundary.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

/** The protected activities, per the update architecture (§6). */
export const ProtectedActivity = {
  Payment: "payment",
  Booking: "booking",
  Offer: "offer",
  Navigation: "navigation",
  Puja: "puja",
  Tracking: "tracking",
  Auth: "auth",
} as const;
export type ProtectedActivityKey = (typeof ProtectedActivity)[keyof typeof ProtectedActivity];

interface ActivityLockValue {
  /** True while at least one protected activity is active. */
  locked: boolean;
  acquire: (key: string) => void;
  release: (key: string) => void;
}

const Ctx = createContext<ActivityLockValue>({
  locked: false,
  acquire: () => {},
  release: () => {},
});

export function ActivityLockProvider({ children }: { children: ReactNode }) {
  // Reference counts per key so two screens can hold the same lock independently.
  const counts = useRef<Map<string, number>>(new Map());
  const [locked, setLocked] = useState(false);

  const recompute = useCallback(() => {
    let any = false;
    for (const n of counts.current.values()) {
      if (n > 0) {
        any = true;
        break;
      }
    }
    setLocked(any);
  }, []);

  const acquire = useCallback(
    (key: string) => {
      counts.current.set(key, (counts.current.get(key) ?? 0) + 1);
      recompute();
    },
    [recompute],
  );

  const release = useCallback(
    (key: string) => {
      const next = (counts.current.get(key) ?? 0) - 1;
      if (next <= 0) counts.current.delete(key);
      else counts.current.set(key, next);
      recompute();
    },
    [recompute],
  );

  const value = useMemo<ActivityLockValue>(
    () => ({ locked, acquire, release }),
    [locked, acquire, release],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/**
 * Mark a protected activity active for the lifetime of a screen/flow. Pass a
 * stable `key` and a boolean `active`; the lock is acquired while `active` is
 * true and always released on unmount.
 */
export function useActivityLock(key: ProtectedActivityKey | string, active: boolean) {
  const { acquire, release } = useContext(Ctx);
  useEffect(() => {
    if (!active) return;
    acquire(key);
    return () => release(key);
  }, [key, active, acquire, release]);
}

/** True while any protected activity is active. */
export function useIsLocked(): boolean {
  return useContext(Ctx).locked;
}
