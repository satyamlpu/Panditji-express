import { api } from "../lib/api";
import { ENDPOINTS } from "./endpoints";

/** OTP-based authentication for the Pandit (partner) role. */
export const authService = {
  /** Request an OTP for a phone number. `dev_code` is only returned in dev. */
  requestOtp(phone: string) {
    return api.post<{ dev_code: string | null }>(ENDPOINTS.auth.otpRequest, {
      phone,
      kind: "pandit",
    });
  },

  /** Verify an OTP and receive an access token. */
  verifyOtp(params: { phone: string; code: string; name?: string }) {
    return api.post<{ access_token: string }>(ENDPOINTS.auth.otpVerify, {
      phone: params.phone,
      kind: "pandit",
      code: params.code,
      name: params.name,
    });
  },
};
