import { api } from "@/lib/api";

export type ReleaseStatus = "draft" | "published" | "archived";

export interface AppRelease {
  id: string;
  app_type: "customer" | "partner";
  platform: "android" | "ios";
  channel: "beta" | "production";
  version: string;
  build_number: number | null;
  download_url: string | null;
  checksum_sha256: string | null;
  release_notes: string | null;
  release_notes_hi: string | null;
  min_supported_version: string | null;
  is_active: boolean;
  status: ReleaseStatus;
  is_mandatory: boolean;
  runtime_version: string | null;
  min_android: string | null;
  size_bytes: number | null;
  play_store_url: string | null;
  app_store_url: string | null;
  artifact_storage_path: string | null;
  release_date: string | null;
  created_at: string;
}

export interface AppReleaseInput {
  app_type: "customer" | "partner";
  platform: "android" | "ios";
  channel: "beta" | "production";
  version: string;
  build_number?: number | null;
  download_url?: string | null;
  checksum_sha256?: string | null;
  release_notes?: string | null;
  release_notes_hi?: string | null;
  min_supported_version?: string | null;
  is_active: boolean;
  is_mandatory?: boolean;
  runtime_version?: string | null;
  min_android?: string | null;
  size_bytes?: number | null;
  play_store_url?: string | null;
  app_store_url?: string | null;
}

const BASE = "/api/v1/admin/app-releases";

export const releasesApi = {
  list: () => api.get<AppRelease[]>(BASE),
  create: (data: AppReleaseInput) => api.post<AppRelease>(BASE, data),
  update: (id: string, data: Partial<AppReleaseInput>) =>
    api.patch<AppRelease>(`${BASE}/${id}`, data),
  remove: (id: string) => api.del<{ message: string }>(`${BASE}/${id}`),
  publish: (id: string) => api.post<AppRelease>(`${BASE}/${id}/publish`),
  unpublish: (id: string) => api.post<AppRelease>(`${BASE}/${id}/unpublish`),
  archive: (id: string) => api.post<AppRelease>(`${BASE}/${id}/archive`),
  rollback: (id: string) => api.post<AppRelease>(`${BASE}/${id}/rollback`),
};
