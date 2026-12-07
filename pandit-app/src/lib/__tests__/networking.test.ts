/**
 * Behavioral tests for the networking layer (src/lib/api.ts).
 *
 * These drive the REAL request pipeline (dedup, retry/backoff, timeout,
 * cancellation, mutation-safety) against a mocked `fetch`, asserting observable
 * behavior — how many times the wire is hit, what is retried, what surfaces —
 * not mocked happy-path returns.
 */
import {
  api,
  setRefreshHandler,
  setToken,
  setUnauthorizedHandler,
} from "../api";

type FetchMock = jest.Mock<Promise<any>, [string, any]>;

function res(status: number, body: unknown) {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: async () => body,
  };
}

/** A fetch that never settles until its abort signal fires (then rejects like
 * the platform does), so timeout/cancel paths can be driven with fake timers. */
function hangingFetch() {
  return jest.fn((_url: string, init: any) => {
    return new Promise((_resolve, reject) => {
      const sig: AbortSignal | undefined = init?.signal;
      if (sig) {
        if (sig.aborted) reject(abortError());
        else sig.addEventListener("abort", () => reject(abortError()));
      }
    });
  });
}

function abortError() {
  const e = new Error("Aborted");
  e.name = "AbortError";
  return e;
}

let fetchMock: FetchMock;

beforeEach(() => {
  // Reset module-level api state between tests.
  setToken(null);
  setRefreshHandler(null);
  setUnauthorizedHandler(null);
  fetchMock = jest.fn();
  global.fetch = fetchMock as unknown as typeof fetch;
});

afterEach(() => {
  jest.useRealTimers();
});

describe("GET de-duplication", () => {
  it("coalesces identical concurrent un-cancellable GETs into one request", async () => {
    let resolveFetch: (v: any) => void;
    fetchMock.mockReturnValue(
      new Promise((r) => {
        resolveFetch = r;
      }),
    );

    const p1 = api.get<{ ok: boolean }>("/x");
    const p2 = api.get<{ ok: boolean }>("/x");
    resolveFetch!(res(200, { ok: true }));
    const [a, b] = await Promise.all([p1, p2]);

    expect(fetchMock).toHaveBeenCalledTimes(1); // one wire hit for both callers
    expect(a).toEqual({ ok: true });
    expect(b).toEqual({ ok: true });
  });

  it("does NOT coalesce GETs that carry their own abort signal", async () => {
    fetchMock.mockResolvedValue(res(200, { ok: true }));
    const c1 = new AbortController();
    const c2 = new AbortController();
    await Promise.all([
      api.get("/y", { signal: c1.signal }),
      api.get("/y", { signal: c2.signal }),
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(2); // each cancellable caller is independent
  });

  it("re-fetches after the in-flight GET settles (map is cleared)", async () => {
    fetchMock.mockResolvedValue(res(200, { ok: true }));
    await api.get("/z");
    await api.get("/z");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("request cancellation", () => {
  it("surfaces an already-aborted signal as an 'aborted' ApiError, not a network error", async () => {
    fetchMock = hangingFetch();
    global.fetch = fetchMock as unknown as typeof fetch;
    const c = new AbortController();
    c.abort();
    await expect(api.get("/slow", { signal: c.signal })).rejects.toMatchObject({
      code: "aborted",
      status: 0,
    });
  });

  it("aborts an in-flight request when the caller's signal fires", async () => {
    fetchMock = hangingFetch();
    global.fetch = fetchMock as unknown as typeof fetch;
    const c = new AbortController();
    const p = api.get("/slow", { signal: c.signal });
    const assertion = expect(p).rejects.toMatchObject({ code: "aborted" });
    c.abort();
    await assertion;
  });
});

describe("timeout handling", () => {
  it("times out a hung request (no caller signal) and surfaces a network error", async () => {
    jest.useFakeTimers();
    fetchMock = hangingFetch();
    global.fetch = fetchMock as unknown as typeof fetch;
    // POST is not retried, so one timeout -> one network_error (clean assertion).
    const p = api.post("/do", { a: 1 });
    const assertion = expect(p).rejects.toMatchObject({ code: "network_error" });
    await jest.advanceTimersByTimeAsync(8001); // default REQUEST_TIMEOUT_MS = 8000
    await assertion;
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("honours a per-endpoint timeout override", async () => {
    jest.useFakeTimers();
    fetchMock = hangingFetch();
    global.fetch = fetchMock as unknown as typeof fetch;
    const p = api.post("/do", { a: 1 }, { timeoutMs: 2000 });
    const assertion = expect(p).rejects.toMatchObject({ code: "network_error" });
    await jest.advanceTimersByTimeAsync(500);
    expect(fetchMock).toHaveBeenCalledTimes(1); // still hung before override elapses
    await jest.advanceTimersByTimeAsync(1600); // now past 2000ms override
    await assertion;
  });
});

describe("bounded retry + backoff (idempotent GET only)", () => {
  it("retries a GET through a transient 5xx and then succeeds", async () => {
    jest.useFakeTimers();
    fetchMock
      .mockResolvedValueOnce(res(500, { error: { code: "server" } }))
      .mockResolvedValueOnce(res(500, { error: { code: "server" } }))
      .mockResolvedValueOnce(res(200, { ok: true }));
    const p = api.get<{ ok: boolean }>("/flaky");
    await jest.advanceTimersByTimeAsync(5000); // let both backoffs elapse
    await expect(p).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(3); // 1 + MAX_GET_RETRIES(2)
  });

  it("gives up after the retry budget and surfaces the error", async () => {
    jest.useFakeTimers();
    fetchMock.mockResolvedValue(res(500, { error: { code: "server", message: "boom" } }));
    const p = api.get("/down");
    const assertion = expect(p).rejects.toMatchObject({ status: 500 });
    await jest.advanceTimersByTimeAsync(5000);
    await assertion;
    expect(fetchMock).toHaveBeenCalledTimes(3); // capped at 3 attempts
  });

  it("recovers a GET across a transient network failure", async () => {
    jest.useFakeTimers();
    fetchMock
      .mockRejectedValueOnce(new Error("ECONNRESET"))
      .mockResolvedValueOnce(res(200, { ok: true }));
    const p = api.get<{ ok: boolean }>("/blip");
    await jest.advanceTimersByTimeAsync(2000);
    await expect(p).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("mutation safety — no duplicate accept/availability side effects", () => {
  it("never retries a POST on a 5xx", async () => {
    fetchMock.mockResolvedValue(res(503, { error: { code: "unavailable" } }));
    await expect(api.post("/partner/bookings/1/accept", {})).rejects.toMatchObject({ status: 503 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("never retries a POST on a network failure", async () => {
    fetchMock.mockRejectedValue(new Error("ECONNRESET"));
    await expect(api.post("/partner/heartbeat")).rejects.toMatchObject({
      code: "network_error",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("never retries a PATCH (availability toggle) on a 5xx", async () => {
    fetchMock.mockResolvedValue(res(500, { error: { code: "server" } }));
    await expect(api.patch("/partner/availability", { availability: "online" })).rejects.toMatchObject({
      status: 500,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1); // no retry — a duplicate toggle would be a side effect
  });

  it("never retries a multipart POST (postForm upload) on a 5xx", async () => {
    fetchMock.mockResolvedValue(res(500, { error: { code: "server" } }));
    const form = new FormData();
    await expect(api.postForm("/partner/verification/doc", form)).rejects.toMatchObject({
      status: 500,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("returns undefined for a 204 mutation with no body", async () => {
    fetchMock.mockResolvedValue(res(204, null));
    await expect(api.post("/partner/notifications/read-all")).resolves.toBeUndefined();
  });
});
