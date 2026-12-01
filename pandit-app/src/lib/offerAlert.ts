/**
 * Offer alert SOUND seam.
 *
 * The custom "incoming booking" alert sound is being produced on a separate
 * track. This module is the single integration point the dashboard already
 * calls when a new offer arrives, so the sound can be dropped in later WITHOUT
 * touching any screen:
 *
 *   1. add the asset, e.g. `assets/sounds/offer-alert.wav`
 *   2. `npx expo install expo-audio`
 *   3. fill in `playOfferAlert` / `stopOfferAlert` below (load the asset once,
 *      create a looping player, play/pause it). The reference shape is in the
 *      comments — the public API here does not change.
 *
 * Until then every function is a SAFE NO-OP: it never throws, never logs, and
 * never blocks. Vibration + haptics (the parts that work today) are handled by
 * `useOfferArrival`; this seam is strictly the audio channel, kept separate so
 * the two can evolve independently.
 */

// Tracks whether the alert is "active" so a future implementation can avoid
// restarting a looping sound on every poll. Harmless while audio is a no-op.
let active = false;

/**
 * Begin the incoming-offer alert sound. Called once when a new offer arrives.
 * No-op today (no asset shipped yet).
 */
export function playOfferAlert(): void {
  if (active) return;
  active = true;
  // When the asset lands:
  //   await player.seekTo(0);
  //   player.loop = true;
  //   player.play();
}

/**
 * Stop the alert sound. Called when the offer is accepted, declined, expires,
 * or the list empties. No-op today.
 */
export function stopOfferAlert(): void {
  if (!active) return;
  active = false;
  // When the asset lands:
  //   player.pause();
}

/** Whether the alert is currently considered active. */
export function isOfferAlertActive(): boolean {
  return active;
}
