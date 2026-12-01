/**
 * Offer alert SOUND channel — the real implementation.
 *
 * This is the single integration point the dashboard calls (via
 * `useOfferArrival`) when a new "incoming booking" offer arrives. It plays an
 * original, bundled bell chime (`assets/sounds/offer-alert.wav`, synthesized by
 * `scripts/generate_offer_alert.py`) on a loop while an offer is on screen, and
 * stops when the offer is accepted / declined / expires / the list empties.
 *
 * The public API (`playOfferAlert` / `stopOfferAlert` / `isOfferAlertActive`)
 * is unchanged from the original no-op seam, so no caller needs to change.
 *
 * SDK 58 (expo-audio) API used — confirmed against
 * https://docs.expo.dev/versions/v58.0.0/sdk/audio/ :
 *   • `createAudioPlayer(source)` → an `AudioPlayer` that does NOT auto-release
 *     (the right choice here: this module owns one long-lived player, outside
 *     React's lifecycle, rather than the `useAudioPlayer` hook).
 *   • `player.loop = true` — boolean property; loops the chime for a persistent
 *     "a booking is waiting" alert.
 *   • `player.play()` / `player.pause()` / `player.seekTo(0)` — transport.
 *   • `player.volume` — 0.0–1.0.
 *   • `setAudioModeAsync({ playsInSilentMode, interruptionMode, shouldPlayInBackground })`
 *     — `playsInSilentMode: true` so the alert is heard even with the iOS ringer
 *     switch silenced (correct for a work alert the pandit is waiting on);
 *     `interruptionMode: 'duckOthers'` to briefly lower other audio instead of
 *     stopping it; `shouldPlayInBackground: false` — see the note below.
 *
 * FOREGROUND / BACKGROUND — honest limits (no false promises):
 *   • This audio path is for the FOREGROUND only. The dashboard polls for
 *     offers only while the app is active, and `shouldPlayInBackground` is
 *     false, so the loop does not (and is not meant to) run in the background.
 *   • When the app is backgrounded, alerting is the OS's job via the
 *     high-importance `booking-offers` notification channel + its bundled sound
 *     (see `src/lib/notifications.ts`). That channel is what remote FCM push
 *     will light up once credentials land.
 *   • OS silent-mode / Do Not Disturb and OEM battery/background-execution
 *     limits are respected and NOT worked around.
 *   • Needs a development build (expo-audio is a native module; not in Expo Go).
 *
 * Web: no-op (the partner app's audio alert is a native-only concern).
 */
import { Platform } from "react-native";
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from "expo-audio";
import { isOfferSoundEnabled } from "./soundPrefs";

const isWeb = Platform.OS === "web";

// Lazily created, module-owned player. Kept across the whole session so we load
// and decode the asset exactly once.
let player: AudioPlayer | null = null;
let audioModeSet = false;
let active = false;

function ensurePlayer(): AudioPlayer | null {
  if (isWeb) return null;
  if (!audioModeSet) {
    audioModeSet = true;
    // Foreground alert: audible through the silent switch, ducking (not killing)
    // other audio, never claiming background playback.
    setAudioModeAsync({
      playsInSilentMode: true,
      interruptionMode: "duckOthers",
      shouldPlayInBackground: false,
    }).catch(() => {
      // non-fatal: playback still works with the platform default mode
    });
  }
  if (!player) {
    try {
      player = createAudioPlayer(require("../../assets/sounds/offer-alert.wav"));
      player.loop = true;
      player.volume = 1.0;
    } catch {
      player = null;
    }
  }
  return player;
}

/**
 * Begin the incoming-offer alert sound (looping). Called once when a NEW offer
 * arrives. No-op on web, when muted by the user's "Incoming booking sound"
 * preference, or if already active (so repeated polls never restart the loop).
 */
export function playOfferAlert(): void {
  if (isWeb || active) return;
  if (!isOfferSoundEnabled()) return;
  const p = ensurePlayer();
  if (!p) return;
  active = true;
  try {
    p.seekTo(0);
    p.play();
  } catch {
    active = false;
  }
}

/**
 * Stop the alert sound. Called when the offer is accepted, declined, expires,
 * or the list empties (and on screen unmount). Safe to call when inactive.
 */
export function stopOfferAlert(): void {
  if (!active) return;
  active = false;
  if (!player) return;
  try {
    player.pause();
    player.seekTo(0);
  } catch {
    // ignore — nothing we can do, and never let a stop throw
  }
}

/** Whether the alert is currently considered active. */
export function isOfferAlertActive(): boolean {
  return active;
}
