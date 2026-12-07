import { api, type RequestOpts } from "../lib/api";
import type { NearbyPandit, Service } from "../types";
import { ENDPOINTS } from "./endpoints";

/** Public catalog + nearby-availability discovery. */
export const discoveryService = {
  /** All bookable pujas/services. */
  listServices(opts?: RequestOpts) {
    return api.get<Service[]>(ENDPOINTS.discovery.services, opts);
  },

  /** Verified Panditjis available near a point for a given service. */
  nearbyPandits(slug: string, lat: number, lng: number, opts?: RequestOpts) {
    return api.get<NearbyPandit[]>(ENDPOINTS.discovery.pandits(slug, lat, lng), opts);
  },
};
