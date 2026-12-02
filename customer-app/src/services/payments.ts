import { api } from "../lib/api";
import { ENDPOINTS } from "./endpoints";

/**
 * Payment order creation. The amount is always computed server-side from the
 * booking; the client only names the booking. Success is NEVER trusted from the
 * client — the backend marks a payment `paid` only after its signed Razorpay
 * webhook fires. This module just creates the order the checkout UI opens.
 */

export interface RazorpayOrder {
  payment_id: string;
  provider_order_id: string;
  amount_paise: number;
  amount_display: string;
  status: string;
  note: string;
}

export const paymentsService = {
  /**
   * Create (or idempotently reuse) a Razorpay order for the caller's booking.
   * Throws ApiError if the provider is disabled server-side (503) or the booking
   * isn't payable — callers catch and fall back to the mock/"not enabled" path.
   */
  createRazorpayOrder(bookingId: string) {
    return api.post<RazorpayOrder>(ENDPOINTS.payments.razorpayOrder, {
      booking_id: bookingId,
    });
  },
};
