/**
 * Service layer — typed wrappers over the API client, one module per domain.
 * Screens call these instead of touching `api` + raw paths directly, which
 * keeps data access (what/where) separate from presentation (how it renders).
 */
export { ENDPOINTS } from "./endpoints";
export { authService } from "./auth";
export { discoveryService } from "./discovery";
export {
  partnerService,
  bookingsService,
  offersService,
  geoService,
  type OnboardInput,
  type RouteResult,
} from "./partner";
export { verificationService } from "./verification";
export { notificationsService, supportService } from "./support";
