/**
 * Types for the app-update / remote-config / feature-flag client.
 *
 * These mirror the backend's public, read-only contracts (see
 * `backend/app/schemas/release.py::UpdatePolicy` and
 * `backend/app/schemas/app_config.py`). They are the single source of truth the
 * mobile client is built against — keep them in step with the backend schema.
 *
 * Everything here is **presentation/config only**. A feature flag or a config
 * field never grants authorization; every security-sensitive action stays
 * server-authoritative on its own endpoint.
 */

export type AppType = "customer" | "partner";
export type UpdatePlatform = "android" | "ios";

/** `GET /api/v1/public/app-update-policy` → what a running app should do. */
export interface UpdatePolicy {
  app_type: string;
  platform: string;
  current_version: string | null;
  latest_version: string | null;
  latest_build: number | null;
  min_supported_version: string | null;
  /** Block until updated (below min-supported, or latest live release is mandatory). */
  update_required: boolean;
  /** A newer live release exists; the update is optional. */
  update_available: boolean;
  is_mandatory: boolean;
  /** Backend/app is in maintenance; show the maintenance screen regardless of version. */
  maintenance: boolean;
  maintenance_message: string | null;
  maintenance_message_hi: string | null;
  download_url: string | null;
  store_url: string | null;
  runtime_version: string | null;
  size_bytes: number | null;
  release_notes: string | null;
  release_notes_hi: string | null;
  release_date: string | null;
}

export interface SupportContact {
  phone?: string | null;
  email?: string | null;
  whatsapp?: string | null;
}

export interface Banner {
  id: string;
  image_url: string;
  link_url?: string | null;
  title?: string | null;
  active: boolean;
}

export interface Announcement {
  active: boolean;
  level: "info" | "warning" | "critical";
  title_en?: string | null;
  title_hi?: string | null;
  body_en?: string | null;
  body_hi?: string | null;
}

/** `GET /api/v1/public/app-config` → everything the app can render without a rebuild. */
export interface AppConfig {
  config_version: number;
  support: SupportContact;
  banners: Banner[];
  announcement: Announcement;
  /** Client-side *visibility* hints only — the backend still enforces the action. */
  payment_visible: boolean;
  location_visible: boolean;
  feature_visibility: Record<string, boolean>;
  notice_en?: string | null;
  notice_hi?: string | null;
}

/** `GET /api/v1/public/feature-flags` → resolved flags for this client context. */
export type FeatureFlags = Record<string, boolean>;

/** Safe baseline so a missing/invalid stored config never yields an empty screen. */
export const DEFAULT_APP_CONFIG: AppConfig = {
  config_version: 0,
  support: {},
  banners: [],
  announcement: { active: false, level: "info" },
  payment_visible: true,
  location_visible: true,
  feature_visibility: {},
  notice_en: null,
  notice_hi: null,
};
