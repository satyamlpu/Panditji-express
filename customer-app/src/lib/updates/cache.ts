/**
 * Last-known-good cache for remote config + flags, in AsyncStorage.
 *
 * This is non-sensitive presentation data (banners, announcements, visibility
 * hints) — AsyncStorage, not SecureStore. Every read/write is best-effort: a
 * failure degrades to "no cache", never a crash. A stored value that no longer
 * parses is treated as absent so a corrupt entry can't wedge the app.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";

export async function cacheGet<T>(key: string): Promise<T | null> {
  try {
    const raw = await AsyncStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export async function cacheSet<T>(key: string, value: T): Promise<void> {
  try {
    await AsyncStorage.setItem(key, JSON.stringify(value));
  } catch {
    // best effort — a failed write only means we refetch next launch
  }
}

/** AsyncStorage keys for the cached payloads + their ETags. */
export const CACHE_KEYS = {
  config: "pje.appConfig.v1",
  configEtag: "pje.appConfig.etag.v1",
  flags: "pje.featureFlags.v1",
  flagsEtag: "pje.featureFlags.etag.v1",
} as const;
