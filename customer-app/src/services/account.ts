import { api, type RequestOpts } from "../lib/api";
import type { Address, Notice, Profile } from "../types";
import { ENDPOINTS } from "./endpoints";

export interface UpdateProfileInput {
  name: string | null;
  language: string | null;
}

export interface CreateAddressInput {
  label: string | null;
  line: string;
  landmark: string | null;
  instructions: string | null;
  lat: number;
  lng: number;
}

/** The customer's own account: profile, saved addresses, notifications. */
export const profileService = {
  get() {
    return api.get<Profile>(ENDPOINTS.profile);
  },
  update(input: UpdateProfileInput) {
    return api.patch<Profile>(ENDPOINTS.profile, input);
  },
  /** Permanently delete the signed-in account and personal data (immediate). */
  deleteAccount() {
    return api.post<{ status: string; deleted_at?: string }>(ENDPOINTS.accountDelete);
  },
};

export const addressesService = {
  list(opts?: RequestOpts) {
    return api.get<Address[]>(ENDPOINTS.addresses, opts);
  },
  create(input: CreateAddressInput) {
    return api.post<Address>(ENDPOINTS.addresses, input);
  },
};

export const notificationsService = {
  list(opts?: RequestOpts) {
    return api.get<Notice[]>(ENDPOINTS.notifications.list, opts);
  },
  /** Fire-and-forget: marking read must never block or error the screen. */
  markAllRead() {
    return api.post(ENDPOINTS.notifications.readAll);
  },
};
