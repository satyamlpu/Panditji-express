/**
 * Pure formatting + domain-math helpers reused across screens. No React, no
 * side effects — trivially testable and safe to import anywhere.
 */

/** Whole rupees parsed from a price display string like "₹1,100". */
export function rupees(display: string): number {
  const n = parseInt(display.replace(/[^0-9]/g, ""), 10);
  return Number.isFinite(n) ? n : 0;
}

/** Format a rupee amount, e.g. 1100 → "₹1,100". */
export function inr(n: number): string {
  return "₹" + n.toLocaleString("en-IN");
}

/** Seconds remaining until an ISO timestamp (never negative). */
export function secondsLeft(expiresAt: string): number {
  return Math.max(0, Math.round((new Date(expiresAt).getTime() - Date.now()) / 1000));
}

/** Locale date + time, e.g. for notification timestamps. */
export function dateTime(iso: string): string {
  return new Date(iso).toLocaleString();
}

/** Coarse relative time, e.g. "5m ago", "2h ago", "3d ago". */
export function timeAgo(iso: string): string {
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}
