import { useEffect, useRef, type ReactNode } from "react";
import { AppState, type AppStateStatus } from "react-native";
import { partnerService } from "../services/partner";
import { useAuth } from "./auth";
import { getIntendedOnline, setIntendedOnline } from "./presenceStore";

// Heartbeat cadence while online. Comfortably inside the backend's 300s
// freshness window with margin for a missed beat. Deliberately NOT tied to any
// screen's poll interval — this runs app-wide whenever the partner is signed in.
const HEARTBEAT_INTERVAL_MS = 45_000;

/**
 * Owns partner presence independently of any screen.
 *
 * While signed in and intended-online, it sends a liveness heartbeat on a fixed
 * cadence and an immediate one on return to the foreground (AppState →
 * "active"). This decouples liveness from the dashboard poll and the focused
 * screen, fixing the "switched tab / minimised briefly / came back" cases that
 * previously let an intentionally-online partner go stale.
 *
 * Known limit (addressed by native Phase B): JS timers are suspended by Android
 * Doze when the phone is locked, so reliable locked-screen presence needs a
 * foreground service + FCM push-to-confirm. See
 * docs/audit/phase-03-availability-and-plan.md. This provider never *claims*
 * presence — it only reports it; the backend's eligibility rules are unchanged.
 */
export function PresenceProvider({ children }: { children: ReactNode }) {
  const { token } = useAuth();
  // Mirror the latest token into a ref so the heartbeat loop's async callbacks
  // (interval tick / foreground resume) always read the current value. Synced in
  // an effect rather than during render — the callbacks only run post-commit.
  const tokenRef = useRef(token);
  useEffect(() => {
    tokenRef.current = token;
  }, [token]);

  // Seed intended-online from the server once per sign-in; clear on sign-out.
  useEffect(() => {
    if (!token) {
      setIntendedOnline(false);
      return;
    }
    let active = true;
    partnerService
      .profile()
      .then((p) => {
        if (active) setIntendedOnline(p.availability === "online");
      })
      .catch(() => {
        /* best-effort seed; the dashboard poll also syncs intent */
      });
    return () => {
      active = false;
    };
  }, [token]);

  // App-level heartbeat loop + foreground-resume beat.
  useEffect(() => {
    if (!token) return;
    const beat = () => {
      if (tokenRef.current && getIntendedOnline()) {
        void partnerService.heartbeat().catch(() => {});
      }
    };
    beat(); // immediate on mount / sign-in
    const id = setInterval(beat, HEARTBEAT_INTERVAL_MS);
    const sub = AppState.addEventListener("change", (s: AppStateStatus) => {
      if (s === "active") beat();
    });
    return () => {
      clearInterval(id);
      sub.remove();
    };
  }, [token]);

  return <>{children}</>;
}
