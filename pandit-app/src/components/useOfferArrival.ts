/**
 * useOfferArrival — fires the "incoming booking" alert exactly when a NEW offer
 * appears (not on every poll, and not on first mount).
 *
 * On arrival it: buzzes the device (a Rapido-style attention pattern via the
 * core RN `Vibration` API), fires a warning haptic (from the shared design
 * system), and calls the `playOfferAlert()` sound seam (a safe no-op until the
 * custom alert sound ships on its own track). When no offers remain it cancels
 * the vibration and stops the alert.
 *
 * App-local for now (noted for later consolidation into the shared system if
 * the customer app ever needs the same behaviour).
 */
import { useEffect, useRef } from "react";
import { Platform, Vibration } from "react-native";
import { haptics } from "../design";
import { playOfferAlert, stopOfferAlert } from "../lib/offerAlert";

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
      haptics.warning();
      if (canVibrate) Vibration.vibrate(OFFER_VIBRATION_PATTERN);
      playOfferAlert();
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
