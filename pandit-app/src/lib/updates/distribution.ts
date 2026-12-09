/**
 * Distribution-aware native-update behaviour.
 *
 * A build knows how it was distributed via the build-time flag
 * `EXPO_PUBLIC_DISTRIBUTION` (set per EAS profile): "play" for the Play Store
 * AAB, "website" for the sideloadable website APK (and dev/sideload default).
 *
 * Google Play policy: a Play-installed app must NOT be pushed to download a
 * website APK. So on Play installs we (a) let Google Play handle OPTIONAL native
 * updates silently (suppress the in-app optional prompt) and (b) always send any
 * remaining native-update CTA to the Play listing, never the website APK.
 * OTA (expo-updates) JS updates are orthogonal and unaffected.
 */
import type { UpdatePolicy } from "./types";

export type Distribution = "play" | "website";

export const DISTRIBUTION: Distribution =
  process.env.EXPO_PUBLIC_DISTRIBUTION === "play" ? "play" : "website";

export function isPlayInstall(distribution: Distribution = DISTRIBUTION): boolean {
  return distribution === "play";
}

type NativeKind = "ok" | "optional" | "mandatory" | "maintenance" | "unknown";

/** Suppress the in-app OPTIONAL native prompt on Play (Play auto-updates it). */
export function applyDistribution(kind: NativeKind, distribution: Distribution): NativeKind {
  if (distribution === "play" && kind === "optional") return "ok";
  return kind;
}

/** Where a native update sends the user. Play installs → Play listing, never the APK. */
export function nativeUpdateTarget(
  policy: UpdatePolicy | null,
  opts: { distribution: Distribution; playUrl: string; downloadUrl: string },
): string {
  if (opts.distribution === "play") return opts.playUrl;
  return policy?.store_url || policy?.download_url || opts.downloadUrl;
}
