/**
 * Shared domain types for the customer app.
 *
 * These mirror the marketplace backend's response schemas. Screens and services
 * import from here instead of re-declaring the same shapes inline, so a backend
 * field change is edited in one place.
 */

/** A centrally-managed image (Media Library) shared with the website. */
export interface Thumbnail {
  url: string;
  thumb_url: string | null;
  alt: string | null;
}

/** A bookable puja/service from discovery. */
export interface Service {
  slug: string;
  title: string;
  title_hi?: string | null;
  summary: string | null;
  price_display: string;
  duration_label: string | null;
  thumbnail?: Thumbnail | null;
}

/** A nearby Panditji returned by discovery (live availability). */
export interface NearbyPandit {
  id: string;
  name: string | null;
  languages: string[];
  distance_km: number;
  eta_minutes?: number | null;
  rating_avg: number | null;
  rating_count: number;
  price_display?: string | null;
  experience_years?: number | null;
  specialisation?: string | null;
}

/** Booking as shown in lists and the home "upcoming" card. */
export interface BookingSummary {
  id: string;
  code: string;
  status: string;
  service_title: string;
  price_display: string;
  created_at?: string;
}

/** Full booking detail with the assigned Panditji and location. */
export interface BookingDetail {
  id: string;
  code: string;
  status: string;
  service_title: string;
  price_display: string;
  address_line: string;
  /** Puja location (customer destination) coordinates. */
  dest_lat: number;
  dest_lng: number;
  assigned_pandit: { id: string; name: string | null } | null;
}

/** Live-tracking snapshot for an assigned booking. */
export interface Tracking {
  booking_status: string;
  has_location: boolean;
  /** Assigned partner's last shared live position (null until they share it). */
  lat: number | null;
  lng: number | null;
  updated_at: string | null;
  eta_minutes: number | null;
  freshness_seconds: number | null;
  is_stale: boolean;
  pandit_name: string | null;
  /** Puja destination (customer) coordinates. */
  dest_lat: number;
  dest_lng: number;
}

/** One entry in a booking's status history. */
export interface BookingEvent {
  from_status: string | null;
  to_status: string;
  actor: string;
  reason: string | null;
  at: string;
}

/** A saved delivery address. */
export interface Address {
  id: string;
  label: string | null;
  line: string;
  landmark: string | null;
  instructions: string | null;
  lat: number;
  lng: number;
}

/** The signed-in customer's profile. */
export interface Profile {
  id: string;
  phone: string;
  name: string | null;
  language: string | null;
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
