import { api } from "../lib/api";
import { ENDPOINTS } from "./endpoints";

/** OTP request/resend response. The provider (dev | msg91) is selected on the
 * backend; the app is provider-agnostic. `dev_code` is populated only by the
 * dev provider with echo enabled — never in production, never by MSG91. */
export interface OtpRequestResult {
  message?: string;
  dev_code: string | null;
  provider?: string | null;
}

/** OTP-based authentication for the Pandit (partner) role. */
export const authService = {
  /** Request an OTP for a phone number. */
  requestOtp(phone: string) {
    return api.post<OtpRequestResult>(ENDPOINTS.auth.otpRequest, {
      phone,
      kind: "pandit",
    });
  },

  /** Resend the OTP for a phone number (same contract as request). */
  resendOtp(phone: string) {
    return api.post<OtpRequestResult>(ENDPOINTS.auth.otpResend, {
      phone,
      kind: "pandit",
    });
  },

  /** Verify an OTP and receive an access + refresh token pair. */
  verifyOtp(params: { phone: string; code: string; name?: string }) {
    return api.post<{ access_token: string; refresh_token?: string | null }>(
      ENDPOINTS.auth.otpVerify,
      {
        phone: params.phone,
        kind: "pandit",
        code: params.code,
        name: params.name,
      },
    );
  },

  /** Rotate a refresh token for a fresh pair. `skipAuthRefresh` stops the api
   * layer from trying to refresh *this* call if it 401s (that would recurse). */
  refresh(refreshToken: string) {
    return api.post<{ access_token: string; refresh_token?: string | null }>(
      ENDPOINTS.auth.refresh,
      { refresh_token: refreshToken },
      { skipAuthRefresh: true },
    );
  },

  /** Revoke a refresh token on explicit sign-out (best-effort). */
  logout(refreshToken: string) {
    return api.post(ENDPOINTS.auth.logout, { refresh_token: refreshToken }, { skipAuthRefresh: true });
  },
};
