/**
 * Shared domain types for the Pandit (partner) app.
 *
 * These mirror the marketplace backend's partner schemas. Screens and services
 * import from here instead of re-declaring the same shapes inline.
 */

/** A puja a Panditji is capable of performing. */
export interface Capability {
  service_id: string;
  slug: string;
  title: string;
}

/** The signed-in Panditji's profile. */
export interface Pandit {
  id: string;
  phone: string;
  name: string | null;
  languages: string[] | null;
  city: string | null;
  // draft | submitted | under_review | action_required | approved | rejected | suspended
  status: string;
  // offline | online | busy | unavailable
  availability: string;
  base_lat: number | null;
  base_lng: number | null;
  service_radius_km: number;
  rating_avg: number | null;
  rating_count: number;
  experience_years: number | null;
  specialisation: string | null;
  capabilities: Capability[];
}

/** An incoming booking request offered to the Panditji. */
export interface Offer {
  booking_id: string;
  code: string;
  service_title: string;
  address_line: string;
  landmark: string | null;
  dest_lat: number;
  dest_lng: number;
  distance_km: number | null;
  price_display: string;
  offered_at: string;
  expires_at: string;
}

/** A booking the Panditji is assigned to (active or historical). */
export interface Booking {
  id: string;
  code: string;
  status: string;
  service_title: string;
  price_display: string;
  mode: string;
  scheduled_at: string | null;
  address_line: string;
  landmark: string | null;
  dest_lat: number;
  dest_lng: number;
  created_at: string;
  confirmed_at: string | null;
}

/** A bookable service (used in onboarding capability selection). */
export interface Service {
  slug: string;
  title: string;
  summary: string | null;
  price_display: string;
  duration_label: string | null;
}

/** An in-app notification. */
export interface Notice {
  id: string;
  kind: string;
  title: string;
  body: string | null;
  read: boolean;
  created_at: string;
}

/** A support ticket in the list view. */
export interface Ticket {
  id: string;
  ref: string;
  subject: string;
  status: string;
  created_at: string;
}

export interface TicketMessage {
  author: string;
  body: string;
  at: string;
}

/** A support ticket with its conversation. */
export interface TicketDetail {
  id: string;
  ref: string;
  subject: string;
  status: string;
  resolution: string | null;
  messages: TicketMessage[];
}

/** A submitted KYC document. */
export interface Doc {
  id: string;
  doc_type: string;
  reference: string | null;
  has_file: boolean;
  content_type: string | null;
  status: string;
  decision_reason: string | null;
  created_at: string;
}

/** The Panditji's verification state and documents. */
export interface Verification {
  status: string;
  documents: Doc[];
}
