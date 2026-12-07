import { Platform } from "react-native";

// The marketplace backend. On web and the iOS simulator, localhost reaches the
// host machine. (Android emulator would use 10.0.2.2.)
const DEFAULT_API_BASE =
  Platform.OS === "android" ? "http://10.0.2.2:8099" : "http://localhost:8099";

// Environment-driven base URL. `EXPO_PUBLIC_*` vars are inlined at build time, so
// each profile (dev / preview / production) can point at a different backend
// without code changes. Unset = local dev default above. For staging/prod set e.g.
// EXPO_PUBLIC_API_BASE=https://panditji-express2.vercel.app
export const API_BASE = process.env.EXPO_PUBLIC_API_BASE || DEFAULT_API_BASE;

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

let authToken: string | null = null;
export function setToken(t: string | null) {
  authToken = t;
  // A fresh token means we are signed in again — re-arm the logout guard so a
  // later genuine 401 can bounce to login once more.
  if (t) loggingOut = false;
}

// The auth layer registers a handler so an expired/invalid token (401 while we
// believed we were signed in) can drop the session and bounce to login, instead
// of surfacing as a silent request failure — used only once a silent refresh
// has been attempted and failed.
let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(fn: (() => void) | null) {
  onUnauthorized = fn;
}

// The auth layer registers a single-flight refresh handler. On a 401 for a
// request we believed was authenticated, the api layer asks it to silently
// rotate the token; it returns true if a fresh access token is now set (so the
// failed request can be retried once) or false if re-auth is impossible (→
// logout). The handler must coalesce concurrent calls into ONE network refresh.
let refreshHandler: (() => Promise<boolean>) | null = null;
export function setRefreshHandler(fn: (() => Promise<boolean>) | null) {
  refreshHandler = fn;
}

// Single-flight logout: with several requests in flight (e.g. the dashboard's
// parallel loads), the token can expire and *each* response comes back 401.
// Without a guard every one of them fires onUnauthorized -> repeated
// router.replace("/login"). Fire the logout exactly once per session; reset in
// setToken() when we sign in again.
let loggingOut = false;

// fetch() has no built-in timeout, so a dead connection would hang forever on a
// flaky mobile network. 8s per attempt (was 15s — far longer than any poll
// interval, which let slow attempts pile up); callers may override per endpoint.
const REQUEST_TIMEOUT_MS = 8000;
// Idempotent GETs may be retried on transient failures; mutations never are.
const MAX_GET_RETRIES = 2;
// Hard cap on total wall-clock across a GET's retries, so a persistently slow
// endpoint surfaces an error in ~18s instead of ~46s of stacked timeouts.
const MAX_TOTAL_MS = 18000;

export interface RequestOpts {
  /** Abort the request when this signal fires (screen unmount / blur). */
  signal?: AbortSignal;
  /** Per-endpoint timeout override in ms (default REQUEST_TIMEOUT_MS). */
  timeoutMs?: number;
  /** Internal: skip the 401 silent-refresh/logout handling for this call.
   * Set on the refresh call itself so it can't recurse into another refresh. */
  skipAuthRefresh?: boolean;
}

function backoff(attempt: number): Promise<void> {
  const delay = 300 * Math.pow(3, attempt) + Math.random() * 150; // 300ms, 900ms + jitter
  return new Promise((resolve) => setTimeout(resolve, delay));
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  external?: AbortSignal,
): Promise<Response> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  // Chain an external (caller) signal to the internal controller so either the
  // caller's cancellation or our timeout aborts the in-flight fetch.
  if (external) {
    if (external.aborted) controller.abort();
    else external.addEventListener("abort", abort);
  }
  const timer = setTimeout(abort, timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    external?.removeEventListener("abort", abort);
  }
}

// In-flight GET de-duplication. Identical concurrent GETs (same token + path)
// share one request instead of each hitting the network — this collapses the
// duplicate reads that a refocus + poll + manual reload can otherwise fire at
// once. Only un-cancellable GETs are coalesced (a caller that passes its own
// signal gets its own request, so its abort can't cancel a shared one).
const inflightGets = new Map<string, Promise<unknown>>();

async function doRequest<T>(
  path: string,
  init: RequestInit | undefined,
  opts: RequestOpts | undefined,
  method: string,
): Promise<T> {
  // For multipart (FormData) uploads, let fetch set Content-Type so it includes
  // the boundary; only default to JSON for ordinary bodies.
  const isForm = typeof FormData !== "undefined" && init?.body instanceof FormData;
  const headers: Record<string, string> = {
    ...(isForm ? {} : { "Content-Type": "application/json" }),
    ...((init?.headers as Record<string, string>) ?? {}),
  };
  if (authToken) headers.Authorization = `Bearer ${authToken}`;

  // Only idempotent GETs are retried. POST/PATCH are never auto-retried — a
  // retried accept/status/location call would be a duplicate side effect.
  const maxAttempts = method === "GET" ? MAX_GET_RETRIES + 1 : 1;
  const timeoutMs = opts?.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const start = Date.now();

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const isLast = attempt === maxAttempts - 1;
    try {
      const res = await fetchWithTimeout(
        `${API_BASE}${path}`,
        { ...init, headers },
        timeoutMs,
        opts?.signal,
      );
      if (res.status === 204) return undefined as T;
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        // Retry idempotent GETs on a transient 5xx — but never past the total cap.
        if (method === "GET" && res.status >= 500 && !isLast && Date.now() - start < MAX_TOTAL_MS) {
          await backoff(attempt);
          continue;
        }
        // A 401 is surfaced as an ApiError; the silent-refresh / logout decision
        // is made by doRequestAuthed (which can retry after a token rotation).
        const err = body?.error ?? {};
        throw new ApiError(res.status, err.code ?? "error", err.message ?? "Request failed");
      }
      return body as T;
    } catch (e) {
      if (e instanceof ApiError) throw e; // a real HTTP error — do not mask as network
      // A caller-initiated abort must surface as-is, not as a retriable network error.
      if (opts?.signal?.aborted) {
        throw new ApiError(0, "aborted", "Request was cancelled.");
      }
      // Network failure or timeout. Retry idempotent GETs within the time cap.
      if (method === "GET" && !isLast && Date.now() - start < MAX_TOTAL_MS) {
        await backoff(attempt);
        continue;
      }
      throw new ApiError(0, "network_error", "Network request failed. Check your connection.");
    }
  }
  // Unreachable, but satisfies the type checker.
  throw new ApiError(0, "network_error", "Network request failed.");
}

function triggerLogout(): void {
  // Guarded so concurrent 401s bounce to login exactly once; re-armed by
  // setToken() when we sign in (or silently refresh) again.
  if (!loggingOut) {
    loggingOut = true;
    onUnauthorized?.();
  }
}

// Wraps a request with the 401 → silent-refresh → retry-once → logout flow.
async function doRequestAuthed<T>(
  path: string,
  init: RequestInit | undefined,
  opts: RequestOpts | undefined,
  method: string,
): Promise<T> {
  try {
    return await doRequest<T>(path, init, opts, method);
  } catch (e) {
    // Only a 401 on a request we believed was authenticated is a candidate for
    // refresh. A 401 without a token (wrong OTP on login) must not log out, and
    // the refresh call itself (skipAuthRefresh) must never recurse.
    if (!(e instanceof ApiError) || e.status !== 401 || !authToken || opts?.skipAuthRefresh) {
      throw e;
    }
    const refreshed = refreshHandler ? await refreshHandler() : false;
    if (refreshed) {
      // Retry exactly once with the rotated token. A 401 means the original
      // request had no effect, so retrying it (even a mutation) is safe.
      try {
        return await doRequest<T>(path, init, opts, method);
      } catch (retryErr) {
        if (retryErr instanceof ApiError && retryErr.status === 401) triggerLogout();
        throw retryErr;
      }
    }
    triggerLogout();
    throw e;
  }
}

function request<T>(path: string, init?: RequestInit, opts?: RequestOpts): Promise<T> {
  const method = (init?.method ?? "GET").toUpperCase();
  // Coalesce identical concurrent un-cancellable GETs.
  if (method === "GET" && !opts?.signal) {
    const key = `${authToken ?? ""}::${path}`;
    const existing = inflightGets.get(key) as Promise<T> | undefined;
    if (existing) return existing;
    const p = doRequestAuthed<T>(path, init, opts, method).finally(() => inflightGets.delete(key));
    inflightGets.set(key, p);
    return p;
  }
  return doRequestAuthed<T>(path, init, opts, method);
}

export const api = {
  get: <T>(p: string, opts?: RequestOpts) => request<T>(p, undefined, opts),
  post: <T>(p: string, data?: unknown, opts?: RequestOpts) =>
    request<T>(p, { method: "POST", body: data ? JSON.stringify(data) : undefined }, opts),
  patch: <T>(p: string, data?: unknown, opts?: RequestOpts) =>
    request<T>(p, { method: "PATCH", body: data ? JSON.stringify(data) : undefined }, opts),
  postForm: <T>(p: string, form: FormData, opts?: RequestOpts) =>
    request<T>(p, { method: "POST", body: form }, opts),
};
