/**
 * useOfferArrival — fires the "incoming booking" alert exactly when a NEW offer
 * appears (not on every poll, and not on first mount).
 *
 * Foreground (the normal case — the dashboard only polls while active): buzzes
 * the device (a Rapido-style attention pattern via the core RN `Vibration`
 * API), fires a warning haptic (from the shared design system), and starts the
 * looping `playOfferAlert()` sound. When no offers remain it cancels the
 * vibration and stops the alert.
 *
 * Not foreground (app backgrounded for a moment while still polling): the OS
 * owns alerting, so we present a LOCAL notification on the high-importance
 * `booking-offers` channel (its bundled chime + vibration) instead of the
 * in-app audio/vibration — so the pandit is never double-alerted. This is also
 * the seam remote FCM push will use once credentials are configured.
 *
 * App-local for now (noted for later consolidation into the shared system if
 * the customer app ever needs the same behaviour).
 */
import { useEffect, useRef } from "react";
import { AppState, Platform, Vibration } from "react-native";
import { haptics } from "../design";
import { playOfferAlert, stopOfferAlert } from "../lib/offerAlert";
import { presentOfferNotification } from "../lib/notifications";

// Two firm buzzes — long enough to notice a hands-free arrival, short enough to
// not feel broken. [wait, vibrate, wait, vibrate] in ms.
const OFFER_VIBRATION_PATTERN = [0, 450, 220, 450];

const canVibrate = Platform.OS === "ios" || Platform.OS === "android";

export function useOfferArrival(offerIds: string[]): void {
  // Stable dependency: identity-free key of the current offer ids.
  const key = offerIds.join("|");
  const seen = useRef<Set<string>>(new Set());
  // Don't alert for offers that were already on screen when we mounted.
  const primed = useRef(false);

  useEffect(() => {
    const ids = key ? key.split("|") : [];

    if (!primed.current) {
      primed.current = true;
      seen.current = new Set(ids);
      return;
    }

    const hasNew = ids.some((id) => !seen.current.has(id));
    if (hasNew) {
      if (AppState.currentState === "active") {
        // Foreground: in-app audio + vibration + haptic.
        haptics.warning();
        if (canVibrate) Vibration.vibrate(OFFER_VIBRATION_PATTERN);
        playOfferAlert();
      } else {
        // Backgrounded: let the OS channel sound + vibrate (no double-alert).
        presentOfferNotification("New booking request", "A customer nearby needs a pandit. Tap to respond.");
      }
    }

    if (ids.length === 0) {
      if (canVibrate) Vibration.cancel();
      stopOfferAlert();
    }

    seen.current = new Set(ids);
  }, [key]);

  // Safety: stop any ongoing alert when the screen unmounts.
  useEffect(() => {
    return () => {
      if (canVibrate) Vibration.cancel();
      stopOfferAlert();
    };
  }, []);
}
