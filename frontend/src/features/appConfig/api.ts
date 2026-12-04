import { api } from "@/lib/api";

export type AppType = "customer" | "partner";
export type Platform = "android" | "ios";

export interface SupportContact {
  phone?: string | null;
  email?: string | null;
  whatsapp?: string | null;
}

export interface Announcement {
  active: boolean;
  level: "info" | "warning" | "critical";
  title_en?: string | null;
  title_hi?: string | null;
  body_en?: string | null;
  body_hi?: string | null;
}

export interface AppConfig {
  config_version: number;
  support: SupportContact;
  banners: { id: string; image_url: string; link_url?: string | null; title?: string | null; active: boolean }[];
  announcement: Announcement;
  payment_visible: boolean;
  location_visible: boolean;
  feature_visibility: Record<string, boolean>;
  notice_en?: string | null;
  notice_hi?: string | null;
}

export interface AppConfigUpdate {
  support?: SupportContact;
  announcement?: Announcement;
  payment_visible?: boolean;
  location_visible?: boolean;
  feature_visibility?: Record<string, boolean>;
  notice_en?: string | null;
  notice_hi?: string | null;
}

export interface MaintenanceState {
  active: boolean;
  message_en?: string | null;
  message_hi?: string | null;
}

export interface FeatureFlag {
  enabled: boolean;
  kill: boolean;
  apps?: AppType[] | null;
  platforms?: Platform[] | null;
  min_version?: string | null;
  tester_numbers?: string[] | null;
  rollout_percent?: number | null;
}

const B = "/api/v1/admin";

export const appConfigApi = {
  getConfig: (app: AppType) => api.get<AppConfig>(`${B}/app-config/${app}`),
  putConfig: (app: AppType, data: AppConfigUpdate) =>
    api.put<AppConfig>(`${B}/app-config/${app}`, data),
  getMaintenance: (app: AppType) => api.get<MaintenanceState>(`${B}/app-maintenance/${app}`),
  putMaintenance: (app: AppType, data: MaintenanceState) =>
    api.put<MaintenanceState>(`${B}/app-maintenance/${app}`, data),
  listFlags: () => api.get<Record<string, FeatureFlag>>(`${B}/feature-flags`),
  putFlag: (name: string, data: FeatureFlag) =>
    api.put<FeatureFlag>(`${B}/feature-flags/${name}`, data),
  removeFlag: (name: string) => api.del<{ message: string }>(`${B}/feature-flags/${name}`),
};
