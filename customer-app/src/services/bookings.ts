import { api, type RequestOpts } from "../lib/api";
import type { BookingDetail, BookingEvent, BookingSummary, Tracking } from "../types";
import { ENDPOINTS } from "./endpoints";

export interface CreateBookingInput {
  service_slug: string;
  mode: "immediate" | "scheduled";
  scheduled_at: string | null;
  address_line: string;
  lat: number;
  lng: number;
  /** When set, dispatch offers this Panditji first (nearest-first fallback). */
  preferred_pandit_id?: string;
}

/** Customer booking lifecycle: browse, create, track, pay, review, cancel. */
export const bookingsService = {
  list(opts?: RequestOpts) {
    return api.get<BookingSummary[]>(ENDPOINTS.bookings.list, opts);
  },

  get(id: string) {
    return api.get<BookingDetail>(ENDPOINTS.bookings.detail(id));
  },

  events(id: string) {
    return api.get<BookingEvent[]>(ENDPOINTS.bookings.events(id));
  },

  tracking(id: string) {
    return api.get<Tracking>(ENDPOINTS.bookings.tracking(id));
  },

  create(input: CreateBookingInput) {
    return api.post<{ id: string }>(ENDPOINTS.bookings.create, input);
  },

  /**
   * Settle a booking: create the provider order, then confirm via the mock
   * gateway. Two sequential POSTs — never retried, so a tap cannot double-pay.
   */
  async pay(id: string): Promise<void> {
    const order = await api.post<{ provider_order_id: string }>(ENDPOINTS.bookings.pay(id));
    await api.post(ENDPOINTS.payments.mockPay, { provider_order_id: order.provider_order_id });
  },

  review(id: string, rating: number, comment: string) {
    return api.post(ENDPOINTS.bookings.review(id), { rating, comment });
  },

  cancel(id: string, reason: string) {
    return api.post(ENDPOINTS.bookings.cancel(id), { reason });
  },
};
