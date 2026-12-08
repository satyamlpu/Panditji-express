import { api } from "@/lib/api";

export type OtaAppType = "customer" | "partner";
export type OtaPlatform = "android" | "ios";
export type OtaChannel = "preview" | "production";
export type OtaKind = "manifest" | "rollback" | "noUpdateAvailable";
export type OtaStatus = "draft" | "testing" | "published" | "archived";

export interface OtaUpdate {
  id: string;
  app_type: OtaAppType;
  platform: OtaPlatform;
  channel: OtaChannel;
  runtime_version: string;
  update_id: string;
  kind: OtaKind;
  status: OtaStatus;
  is_active: boolean;
  rollout_percent: number;
  published_at: string | null;
  approved_by_email: string | null;
  approved_at: string | null;
  signature_keyid: string;
  signature_alg: string;
  signature_valid: boolean | null;
  commit_sha: string | null;
  message: string | null;
  message_hi: string | null;
  created_at: string;
}

export interface OtaHealth {
  total: number;
  by_status: Record<string, number>;
  active_targets: number;
  conflicts: Record<string, number>;
  pending_production_approval: number;
  last_published_at: string | null;
  owner_gate_configured: boolean;
}

export interface OtaPatch {
  rollout_percent?: number;
  message?: string | null;
  message_hi?: string | null;
}

export interface OtaHistoryEntry {
  action: string;
  actor_email: string | null;
  at: string | null;
  meta: Record<string, unknown> | null;
  ip: string | null;
}

export interface OtaListFilters {
  app_type?: OtaAppType | "";
  channel?: OtaChannel | "";
  status?: OtaStatus | "";
  kind?: OtaKind | "";
}

const BASE = "/api/v1/admin/ota-updates";

function qs(filters: OtaListFilters): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(filters)) if (v) p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
}

export const otaApi = {
  list: (filters: OtaListFilters = {}) => api.get<OtaUpdate[]>(`${BASE}${qs(filters)}`),
  health: () => api.get<OtaHealth>(`${BASE}/health`),
  patch: (id: string, data: OtaPatch) => api.patch<OtaUpdate>(`${BASE}/${id}`, data),
  approve: (id: string) => api.post<OtaUpdate>(`${BASE}/${id}/approve`),
  publish: (id: string) => api.post<OtaUpdate>(`${BASE}/${id}/publish`),
  unpublish: (id: string) => api.post<OtaUpdate>(`${BASE}/${id}/unpublish`),
  rollback: (id: string) => api.post<OtaUpdate>(`${BASE}/${id}/rollback`),
  remove: (id: string) => api.del<{ message: string }>(`${BASE}/${id}`),
  history: (id: string) => api.get<OtaHistoryEntry[]>(`${BASE}/${id}/history`),
};
