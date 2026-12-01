import type { Address } from "../types";

/**
 * Location handling for discovery + booking.
 *
 * The app has no GPS / geocoding yet (a later increment), so coordinates come
 * from the customer's own saved addresses. When none exist we fall back to a
 * neutral regional coordinate purely so the "nearby availability" query has a
 * point to search around — it is never surfaced to the user as a place name,
 * and any precise, user-facing location is always a real saved address.
 */
export interface Coord {
  lat: number;
  lng: number;
}

/** Neutral regional fallback (central India). Used only for the nearby query
 * before a saved address exists; replaced by real address coordinates once the
 * customer has one. Not shown to users. */
export const FALLBACK_COORD: Coord = { lat: 26.4499, lng: 80.3319 };

/** A short, human label for a saved address (its label, else the first line). */
export function addressLabel(a: Address): string {
  const label = a.label?.trim();
  if (label) return label;
  const line = a.line?.trim() ?? "";
  return line.length > 32 ? `${line.slice(0, 32)}…` : line || "Saved address";
}
