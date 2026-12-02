import { api } from "../lib/api";
import { ENDPOINTS } from "./endpoints";

/** Register / unregister this device's push token with the backend registry. */
export const pushService = {
  register(token: string, platform: string) {
    return api.post(ENDPOINTS.pushToken, { token, platform });
  },
  // DELETE with a query param — mirrors the backend's delete_push_token route.
  unregister(token: string) {
    return api.del(ENDPOINTS.pushToken + `?token=${encodeURIComponent(token)}`);
  },
};
