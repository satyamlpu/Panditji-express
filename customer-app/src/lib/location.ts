import * as Location from "expo-location";
import type { Address } from "../types";

/**
 * Device location for discovery + booking.
 *
 * Coordinates come, in order of preference, from: (1) the device's real GPS via
 * expo-location (foreground permission), (2) the customer's own saved address,
 * (3) a neutral regional fallback used only so the "nearby" query has a point to
 * search around. The fallback is never surfaced as a place name.
 */
export interface Coord {
  lat: number;
  lng: number;
}

/** Neutral regional fallback (central India). Used only for the nearby query
 * before a real location (GPS or saved address) exists. Not shown to users. */
export const FALLBACK_COORD: Coord = { lat: 26.4499, lng: 80.3319 };

/** Outcome of a current-location request — distinguishes the graceful states so
 * the UI can show the right message (ask, open settings, or just proceed). */
export type LocationResult =
  | { ok: true; coord: Coord; accuracy: number | null }
  | { ok: false; reason: "denied" | "blocked" | "unavailable" };

/**
 * Request foreground permission (if needed) and read the current position.
 *
 * Never throws — every failure maps to a `LocationResult` the caller can render:
 *   - "denied"      → user declined but can be asked again
 *   - "blocked"     → user declined and must enable it in Settings (canAskAgain=false)
 *   - "unavailable" → services off / hardware error / timeout
 */
export async function getCurrentCoord(): Promise<LocationResult> {
  try {
    const perm = await Location.requestForegroundPermissionsAsync();
    if (perm.status !== Location.PermissionStatus.GRANTED) {
      return { ok: false, reason: perm.canAskAgain ? "denied" : "blocked" };
    }
    const pos = await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.Balanced,
    });
    return {
      ok: true,
      coord: { lat: pos.coords.latitude, lng: pos.coords.longitude },
      accuracy: pos.coords.accuracy ?? null,
    };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}

/** Check the current permission status without prompting (for pre-flight UI). */
export async function getLocationPermission(): Promise<Location.PermissionStatus> {
  try {
    const perm = await Location.getForegroundPermissionsAsync();
    return perm.status;
  } catch {
    return Location.PermissionStatus.UNDETERMINED;
  }
}

/** A short, human label for a saved address (its label, else the first line). */
export function addressLabel(a: Address): string {
  const label = a.label?.trim();
  if (label) return label;
  const line = a.line?.trim() ?? "";
  return line.length > 32 ? `${line.slice(0, 32)}…` : line || "Saved address";
}
