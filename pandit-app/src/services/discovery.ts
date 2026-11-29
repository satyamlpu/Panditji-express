import { api } from "../lib/api";
import type { Service } from "../types";
import { ENDPOINTS } from "./endpoints";

/** Public catalog used during onboarding (capability selection). */
export const discoveryService = {
  listServices() {
    return api.get<Service[]>(ENDPOINTS.discovery.services);
  },
};
