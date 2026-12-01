/**
 * soundPrefs — the persisted "Incoming booking sound" preference.
 *
 * `playOfferAlert()` is a synchronous fire-and-forget call made from
 * `useOfferArrival` the instant a new offer id appears, so it cannot `await` a
 * storage read. We therefore keep the value in a module-level cache that:
 *   • starts at the default (ON),
 *   • is hydrated once from AsyncStorage at app init (`initSoundPref`),
 *   • is updated synchronously whenever the user flips the toggle.
 *
 * This is a UI preference, not a secret, so AsyncStorage (not SecureStore) is
 * the right store. A failed read/write degrades to the in-memory value and
 * never throws.
 *
 * Vibration/haptics have their own gate in `useOfferArrival`; this flag governs
 * ONLY the audio channel, so turning the sound off still leaves the device
 * buzzing (quiet-but-felt), which is usually what a working pandit wants.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";

const SOUND_PREF_KEY = "pje_offer_sound_enabled";
const DEFAULT_ENABLED = true;

let enabled = DEFAULT_ENABLED;
let hydrated = false;

type Listener = (value: boolean) => void;
const listeners = new Set<Listener>();

/** Synchronous getter used by the audio seam on the hot path. */
export function isOfferSoundEnabled(): boolean {
  return enabled;
}

/** Hydrate the cached value from storage. Call once at app init. */
export async function initSoundPref(): Promise<void> {
  if (hydrated) return;
  hydrated = true;
  try {
    const saved = await AsyncStorage.getItem(SOUND_PREF_KEY);
    if (saved === "0" || saved === "1") {
      enabled = saved === "1";
      listeners.forEach((l) => l(enabled));
    }
  } catch {
    // keep the default; a failed read just means "sound on"
  }
}

/** Flip the preference: update memory immediately, then persist best-effort. */
export function setOfferSoundEnabled(value: boolean): void {
  enabled = value;
  listeners.forEach((l) => l(enabled));
  AsyncStorage.setItem(SOUND_PREF_KEY, value ? "1" : "0").catch(() => {
    // best effort — the in-memory value still holds for this session
  });
}

/** Subscribe to changes (used by the Profile toggle hook). Returns an unsubscribe. */
export function subscribeOfferSound(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
