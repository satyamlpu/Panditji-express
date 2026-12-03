/**
 * Per-app constants for the update client. This is the ONLY file in
 * `lib/updates/` that differs between the Customer and Partner apps; everything
 * else is shared logic parameterised by these values.
 */
import { API_BASE } from "../api";
import type { AppType } from "./types";

/** This binary's app type, sent to the policy/config/flag endpoints. */
export const APP_TYPE: AppType = "customer";

/** The permanent website download route for a mandatory native update. */
export const DOWNLOAD_PATH = "/download/customer";

/**
 * Website origin that serves the `/download/*` routes. Frontend + backend are
 * co-deployed, so this defaults to the API origin; override with
 * EXPO_PUBLIC_WEBSITE_BASE if the website is on its own domain.
 */
export const WEBSITE_BASE = process.env.EXPO_PUBLIC_WEBSITE_BASE || API_BASE;

/** Fallback download page when the policy carries no explicit URL. */
export const DOWNLOAD_URL = `${WEBSITE_BASE}${DOWNLOAD_PATH}`;
