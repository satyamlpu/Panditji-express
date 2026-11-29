import { api } from "../lib/api";
import type { NearbyPandit, Service } from "../types";
import { ENDPOINTS } from "./endpoints";

/** Public catalog + nearby-availability discovery. */
export const discoveryService = {
  /** All bookable pujas/services. */
  listServices() {
    return api.get<Service[]>(ENDPOINTS.discovery.services);
  },

  /** Verified Panditjis available near a point for a given service. */
  nearbyPandits(slug: string, lat: number, lng: number) {
    return api.get<NearbyPandit[]>(ENDPOINTS.discovery.pandits(slug, lat, lng));
  },
};
