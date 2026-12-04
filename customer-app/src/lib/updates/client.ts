/**
 * Read-only HTTP client for the public app-update / config / feature-flag
 * endpoints. Kept separate from `lib/api.ts` because these calls are
 * unauthenticated, must send/read ETag headers (conditional 304), and must
 * never throw a dead-session (401) side effect.
 *
 * Every call has a short timeout and surfaces failures as a typed result so the
 * caller can degrade to last-known-good rather than crash.
 */
import { API_BASE } from "../api";
import type { AppConfig, FeatureFlags, UpdatePolicy } from "./types";

const PUBLIC = `${API_BASE}/api/v1/public`;
const TIMEOUT_MS = 10000;

async function getJson(url: string, headers?: Record<string, string>): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, {
      method: "GET",
      headers: { Accept: "application/json", ...(headers ?? {}) },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

export interface PolicyQuery {
  appType: string;
  platform: string;
  version?: string | null;
  build?: number | null;
}

/** Fetch the native-update / maintenance policy. Throws on network/HTTP error. */
export async function fetchUpdatePolicy(q: PolicyQuery): Promise<UpdatePolicy> {
  const params = new URLSearchParams({ app_type: q.appType, platform: q.platform });
  if (q.version) params.set("version", q.version);
  if (q.build != null && Number.isFinite(q.build)) params.set("build", String(q.build));
  const res = await getJson(`${PUBLIC}/app-update-policy?${params.toString()}`);
  if (!res.ok) throw new Error(`policy ${res.status}`);
  return (await res.json()) as UpdatePolicy;
}

/** A conditional fetch result: `notModified` means reuse the cached value. */
export interface Conditional<T> {
  data: T | null;
  etag: string | null;
  notModified: boolean;
}

export async function fetchAppConfig(
  appType: string,
  etag?: string | null,
): Promise<Conditional<AppConfig>> {
  const headers = etag ? { "If-None-Match": etag } : undefined;
  const res = await getJson(`${PUBLIC}/app-config?app_type=${encodeURIComponent(appType)}`, headers);
  const nextEtag = res.headers.get("etag") ?? etag ?? null;
  if (res.status === 304) return { data: null, etag: nextEtag, notModified: true };
  if (!res.ok) throw new Error(`app-config ${res.status}`);
  return { data: (await res.json()) as AppConfig, etag: nextEtag, notModified: false };
}

export async function fetchFeatureFlags(
  appType: string,
  platform: string,
  version?: string | null,
  etag?: string | null,
): Promise<Conditional<FeatureFlags>> {
  const params = new URLSearchParams({ app_type: appType, platform });
  if (version) params.set("version", version);
  const headers = etag ? { "If-None-Match": etag } : undefined;
  const res = await getJson(`${PUBLIC}/feature-flags?${params.toString()}`, headers);
  const nextEtag = res.headers.get("etag") ?? etag ?? null;
  if (res.status === 304) return { data: null, etag: nextEtag, notModified: true };
  if (!res.ok) throw new Error(`feature-flags ${res.status}`);
  const body = (await res.json()) as { flags?: FeatureFlags };
  return { data: body.flags ?? {}, etag: nextEtag, notModified: false };
}
