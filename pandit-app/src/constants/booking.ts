/**
 * Booking-domain constants and the partner's linear status machine. These are
 * runtime values (not types), kept out of `types/` and reused across screens.
 */

/** States where a partner is committed and actively working a booking. */
export const ACTIVE_STATES = ["confirmed", "en_route", "arrived", "in_progress"];

/** States that end the dispatch (no further transitions). */
export const TERMINAL_STATES = [
  "completed",
  "expired",
  "no_partner_available",
  "rejected",
  "cancelled_customer",
  "cancelled_partner",
  "cancelled_platform",
];

/** The linear status chain the partner advances through (matches dispatch._NEXT). */
const NEXT: Record<string, { to: string; label: string }> = {
  confirmed: { to: "en_route", label: "Start travelling" },
  en_route: { to: "arrived", label: "I've arrived" },
  arrived: { to: "in_progress", label: "Start the puja" },
  in_progress: { to: "completed", label: "Mark completed" },
};

/** The next transition from a status, or null if none. */
export const nextStep = (status: string) => NEXT[status] ?? null;

/** Languages offered for onboarding (demo set for the Kanpur launch region). */
export const LANGUAGES = ["Hindi", "Sanskrit", "English", "Awadhi", "Bhojpuri", "Maithili"];

/** Demo base location (Kanpur centre). A production app reads this from GPS. */
export const KANPUR = { lat: 26.4499, lng: 80.3319 };
