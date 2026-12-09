/**
 * Single source of truth for every marketplace API path the partner app calls.
 *
 * Keeping paths here (instead of inline string literals scattered across
 * screens) means a backend route rename is a one-line change, and typos are
 * caught by the service functions that consume these builders.
 */
const V1 = "/api/v1/mp";

export const ENDPOINTS = {
  auth: {
    otpRequest: `${V1}/auth/otp/request`,
    otpResend: `${V1}/auth/otp/resend`,
    otpVerify: `${V1}/auth/otp/verify`,
    refresh: `${V1}/auth/refresh`,
    logout: `${V1}/auth/logout`,
  },
  discovery: {
    services: `${V1}/discovery/services`,
  },
  partner: {
    profile: `${V1}/partner/profile`,
    accountDelete: `${V1}/partner/account/delete`,
    onboard: `${V1}/partner/onboard`,
    availability: `${V1}/partner/availability`,
    heartbeat: `${V1}/partner/heartbeat`,
    location: `${V1}/partner/location`,
    bookings: `${V1}/partner/bookings`,
    bookingStatus: (id: string) => `${V1}/partner/bookings/${id}/status`,
    offers: `${V1}/partner/booking-requests`,
    offerAction: (id: string, action: "accept" | "reject") =>
      `${V1}/partner/booking-requests/${id}/${action}`,
    verification: `${V1}/partner/verification`,
    verificationDocuments: `${V1}/partner/verification/documents`,
    pushToken: `${V1}/partner/push-token`,
  },
  geo: {
    route: `${V1}/geo/route`,
  },
  notifications: {
    list: `${V1}/partner/notifications`,
    readAll: `${V1}/partner/notifications/read-all`,
  },
  support: {
    tickets: `${V1}/partner/support/tickets`,
    ticket: (id: string) => `${V1}/partner/support/tickets/${id}`,
    reply: (id: string) => `${V1}/partner/support/tickets/${id}/reply`,
  },
} as const;
