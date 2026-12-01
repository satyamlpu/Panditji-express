/**
 * Pure formatting + domain-math helpers reused across screens. No React, no
 * side effects — trivially testable and safe to import anywhere.
 *
 * NOTE: there is deliberately NO "parse ₹ from a display string" helper. The
 * backend `price_display` is a presentation string ("₹1,100", "On request",
 * ranges) and must never be regex-parsed back into a number for client-side
 * finance totals — that fabricates figures that ignore commission and payouts.
 * Screens show each booking's real `price_display` as-is and aggregate by COUNT.
 */

/** Format a rupee amount, e.g. 1100 → "₹1,100". For values the app itself owns. */
export function inr(n: number): string {
  return "₹" + n.toLocaleString("en-IN");
}

/** Seconds remaining until an ISO timestamp (never negative). */
export function secondsLeft(expiresAt: string): number {
  return Math.max(0, Math.round((new Date(expiresAt).getTime() - Date.now()) / 1000));
}

/**
 * Whole seconds between two ISO timestamps (never below 1, so it is safe as a
 * denominator). Used to size an offer's countdown against its real server
 * window (`offered_at` → `expires_at`), not a client-side guess.
 */
export function secondsBetween(fromIso: string, toIso: string): number {
  return Math.max(1, Math.round((new Date(toIso).getTime() - new Date(fromIso).getTime()) / 1000));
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
