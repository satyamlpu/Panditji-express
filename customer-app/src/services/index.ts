/**
 * Service layer — typed wrappers over the API client, one module per domain.
 * Screens call these instead of touching `api` + raw paths directly, which
 * keeps data access (what/where) separate from presentation (how it renders).
 */
export { ENDPOINTS } from "./endpoints";
export { authService } from "./auth";
export { discoveryService } from "./discovery";
export { bookingsService, type CreateBookingInput } from "./bookings";
export {
  profileService,
  addressesService,
  notificationsService,
  type UpdateProfileInput,
  type CreateAddressInput,
} from "./account";
export { supportService } from "./support";
export { geoService, type GeocodeResult, type RouteResult } from "./geo";
export { paymentsService, type RazorpayOrder } from "./payments";
export { pushService } from "./push";
