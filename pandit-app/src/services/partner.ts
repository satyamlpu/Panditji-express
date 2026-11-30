import { api } from "../lib/api";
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
  profile() {
    return api.get<Pandit>(ENDPOINTS.partner.profile);
  },

  onboard(input: OnboardInput) {
    return api.post<Pandit>(ENDPOINTS.partner.onboard, input);
  },

  setAvailability(availability: "online" | "offline") {
    return api.patch<Pandit>(ENDPOINTS.partner.availability, { availability });
  },

  /** Liveness ping while online; fire-and-forget. */
  heartbeat() {
    return api.post(ENDPOINTS.partner.heartbeat);
  },
};

/** Bookings the Panditji is assigned to, and their lifecycle transitions. */
export const bookingsService = {
  list() {
    return api.get<Booking[]>(ENDPOINTS.partner.bookings);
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
  list() {
    return api.get<Offer[]>(ENDPOINTS.partner.offers);
  },

  /** Respond to an offer. Never auto-retried — a resend could double-accept. */
  respond(bookingId: string, action: "accept" | "reject") {
    return api.post(ENDPOINTS.partner.offerAction(bookingId, action));
  },
};
