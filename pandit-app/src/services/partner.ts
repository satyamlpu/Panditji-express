import { api, type RequestOpts } from "../lib/api";
import { setIntendedOnline } from "../lib/presenceStore";
import type { Booking, Offer, Pandit } from "../types";
import { ENDPOINTS } from "./endpoints";

export interface OnboardInput {
  name: string;
  languages: string[];
  city: string | null;
  base_lat: number;
  base_lng: number;
  service_radius_km: number;
  service_slugs: string[];
  experience_years: number | null;
  specialisation: string | null;
}

/** Panditji profile, availability and onboarding. */
export const partnerService = {
  profile(opts?: RequestOpts) {
    return api.get<Pandit>(ENDPOINTS.partner.profile, opts);
  },

  /** Permanently delete the signed-in Pandit account and personal data (immediate). */
  deleteAccount() {
    return api.post<{ status: string; deleted_at?: string }>(ENDPOINTS.partner.accountDelete);
  },

  onboard(input: OnboardInput) {
    return api.post<Pandit>(ENDPOINTS.partner.onboard, input);
  },

  setAvailability(availability: "online" | "offline") {
    // Record the partner's explicit intent so the app-level PresenceProvider
    // heartbeats (or stops) immediately, without waiting for a screen to poll.
    setIntendedOnline(availability === "online");
    return api.patch<Pandit>(ENDPOINTS.partner.availability, { availability });
  },

  /** Liveness ping while online; fire-and-forget. */
  heartbeat() {
    return api.post(ENDPOINTS.partner.heartbeat);
  },

  /**
   * Register a device push token (Expo push token, or a raw FCM/APNs token) so
   * the backend can deliver new-offer notifications. Best-effort; the caller
   * swallows failures (push is an enhancement, never a blocker).
   */
  registerPushToken(token: string, platform: string) {
    return api.post<{ ok: boolean }>(ENDPOINTS.partner.pushToken, { token, platform });
  },
};

/** The road-route result returned by the backend geo API. */
export interface RouteResult {
  distance_m: number;
  distance_text: string;
  duration_s: number;
  duration_text: string;
  source: string;
}

/**
 * Geo helpers. The backend's road-route endpoint is gated behind a server-side
 * Maps key; when that key is unset it returns 503 `provider_disabled`, and when
 * no road route exists it returns `{ found: false }`. Callers treat any of those
 * as "no route" and fall back to a labelled straight-line estimate — a
 * road distance is never fabricated client-side.
 */
export const geoService = {
  async route(
    origin: { lat: number; lng: number },
    dest: { lat: number; lng: number },
  ): Promise<RouteResult | null> {
    const q =
      `?origin_lat=${origin.lat}&origin_lng=${origin.lng}` +
      `&dest_lat=${dest.lat}&dest_lng=${dest.lng}`;
    try {
      const r = await api.get<{ found: boolean; route: RouteResult | null }>(
        ENDPOINTS.geo.route + q,
      );
      return r.found ? r.route : null;
    } catch {
      // provider disabled (503) / network — no road route available.
      return null;
    }
  },
};

/** Bookings the Panditji is assigned to, and their lifecycle transitions. */
export const bookingsService = {
  list(opts?: RequestOpts) {
    return api.get<Booking[]>(ENDPOINTS.partner.bookings, opts);
  },

  /** Advance a booking to the next lifecycle status. Never auto-retried. */
  advance(id: string, toStatus: string) {
    return api.post<Booking>(ENDPOINTS.partner.bookingStatus(id), { to_status: toStatus });
  },

  /** Share the partner's current position; returns the customer-facing ETA. */
  pingLocation(lat: number, lng: number, accuracyM = 20) {
    return api.post<{ eta_minutes: number }>(ENDPOINTS.partner.location, {
      lat,
      lng,
      accuracy_m: accuracyM,
    });
  },
};

/** Incoming booking requests (offers) and accept/reject responses. */
export const offersService = {
  list(opts?: RequestOpts) {
    return api.get<Offer[]>(ENDPOINTS.partner.offers, opts);
  },

  /** Respond to an offer. Never auto-retried — a resend could double-accept. */
  respond(bookingId: string, action: "accept" | "reject") {
    return api.post(ENDPOINTS.partner.offerAction(bookingId, action));
  },
};
