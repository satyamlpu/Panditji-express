/**
 * Pure formatting helpers reused across screens. No React, no side effects —
 * trivially testable and safe to import anywhere.
 */

/** Short calendar date, e.g. "7 Nov". */
export function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

/** Locale date + time, e.g. for notification and history timestamps. */
export function dateTime(iso: string): string {
  return new Date(iso).toLocaleString();
}
