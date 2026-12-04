/**
 * The single global update surface. Mount once at the app root (after the
 * navigator). It reads the update + activity-lock state and renders at most one
 * overlay:
 *
 *   maintenance  → blocking MaintenanceScreen
 *   mandatory    → blocking MandatoryUpdateScreen (→ /download route)
 *   OTA ready    → dismissible "restart to apply" bar
 *   optional     → dismissible OptionalUpdateSheet
 *   OTA failed   → dismissible retry bar
 *
 * CRITICAL: while a protected activity is locked (payment, booking, offer,
 * navigation, puja, tracking, auth) NOTHING is shown and no reload happens —
 * the deferred surface reappears at the next safe boundary.
 */
import { useState } from "react";
import { useAppUpdates, useIsLocked } from "../../lib/updates";
import {
  MaintenanceScreen,
  MandatoryUpdateScreen,
  OptionalUpdateSheet,
  UpdateFailedBar,
  UpdateReadyBar,
} from "./UpdateScreens";

export function UpdateGate() {
  const locked = useIsLocked();
  const {
    policy,
    policyKind,
    ota,
    otaErrorCount,
    optionalDismissed,
    applyDownloadedUpdate,
    dismissOptional,
    checkNow,
  } = useAppUpdates();
  // Track which error "episode" was dismissed so a *fresh* failure re-surfaces.
  const [dismissedErrorCount, setDismissedErrorCount] = useState(0);

  // Never interrupt a protected activity — defer everything.
  if (locked) return null;

  if (policyKind === "maintenance") return <MaintenanceScreen policy={policy} />;
  if (policyKind === "mandatory") return <MandatoryUpdateScreen policy={policy} />;

  // Non-blocking surfaces, in priority order.
  if (ota === "ready") return <UpdateReadyBar onRestart={applyDownloadedUpdate} />;

  if (policyKind === "optional" && !optionalDismissed) {
    return <OptionalUpdateSheet visible policy={policy} onDismiss={dismissOptional} />;
  }

  if (ota === "error" && otaErrorCount > dismissedErrorCount) {
    return (
      <UpdateFailedBar
        onRetry={() => {
          setDismissedErrorCount(otaErrorCount);
          checkNow();
        }}
        onDismiss={() => setDismissedErrorCount(otaErrorCount)}
      />
    );
  }

  return null;
}
