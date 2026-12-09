/**
 * Single source of truth for every marketplace API path the customer app calls.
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
    pandits: (slug: string, lat: number, lng: number) =>
      `${V1}/discovery/pandits?service_slug=${encodeURIComponent(slug)}&lat=${lat}&lng=${lng}`,
  },
  profile: `${V1}/customer/profile`,
  accountDelete: `${V1}/customer/account/delete`,
  addresses: `${V1}/customer/addresses`,
  notifications: {
    list: `${V1}/customer/notifications`,
    readAll: `${V1}/customer/notifications/read-all`,
  },
  bookings: {
    list: `${V1}/customer/bookings`,
    create: `${V1}/customer/bookings`,
    detail: (id: string) => `${V1}/customer/bookings/${id}`,
    events: (id: string) => `${V1}/customer/bookings/${id}/events`,
    tracking: (id: string) => `${V1}/customer/bookings/${id}/tracking`,
    pay: (id: string) => `${V1}/customer/bookings/${id}/pay`,
    review: (id: string) => `${V1}/customer/bookings/${id}/review`,
    cancel: (id: string) => `${V1}/customer/bookings/${id}/cancel`,
  },
  payments: {
    mockPay: `${V1}/payments/mock/pay`,
    razorpayOrder: `${V1}/payments/razorpay/order`,
  },
  geo: {
    geocode: (q: string) => `${V1}/geo/geocode?q=${encodeURIComponent(q)}`,
    route: (oLat: number, oLng: number, dLat: number, dLng: number) =>
      `${V1}/geo/route?origin_lat=${oLat}&origin_lng=${oLng}&dest_lat=${dLat}&dest_lng=${dLng}`,
  },
  pushToken: `${V1}/customer/push-token`,
  support: {
    tickets: `${V1}/customer/support/tickets`,
    ticket: (id: string) => `${V1}/customer/support/tickets/${id}`,
    reply: (id: string) => `${V1}/customer/support/tickets/${id}/reply`,
  },
} as const;
