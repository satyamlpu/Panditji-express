/**
 * Behavioral tests for the api layer's 401 → silent-refresh → retry → logout
 * state machine (src/lib/api.ts doRequestAuthed + triggerLogout).
 *
 * The provider-level single-flight + SecureStore behavior is covered separately
 * in auth-provider.test.tsx; here we assert the api layer's contract with a
 * stubbed refresh handler.
 */
import {
  ApiError,
  api,
  setRefreshHandler,
  setToken,
  setUnauthorizedHandler,
} from "../api";

function res(status: number, body: unknown) {
  return { status, ok: status >= 200 && status < 300, json: async () => body };
}
const unauthorized = () => res(401, { error: { code: "unauthorized", message: "expired" } });

let fetchMock: jest.Mock;
let onLogout: jest.Mock;

beforeEach(() => {
  setToken(null);
  setRefreshHandler(null);
  setUnauthorizedHandler(null);
  fetchMock = jest.fn();
  global.fetch = fetchMock as unknown as typeof fetch;
  onLogout = jest.fn();
  setUnauthorizedHandler(onLogout);
});

describe("access-token expiry → silent refresh → replay", () => {
  it("refreshes once on a 401 and replays the original request successfully", async () => {
    setToken("expired-access");
    fetchMock
      .mockResolvedValueOnce(unauthorized()) // first attempt: token expired
      .mockResolvedValueOnce(res(200, { profile: "me" })); // replay after refresh
    const refresh = jest.fn(async () => {
      setToken("fresh-access"); // handler installs the rotated token
      return true;
    });
    setRefreshHandler(refresh);

    await expect(api.get("/mp/customer/profile")).resolves.toEqual({ profile: "me" });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    // The replay carried the rotated token.
    const replayAuth = fetchMock.mock.calls[1][1].headers.Authorization;
    expect(replayAuth).toBe("Bearer fresh-access");
    expect(onLogout).not.toHaveBeenCalled();
  });

  it("retries the rotated request EXACTLY once — a second 401 logs out, no loop", async () => {
    setToken("expired");
    fetchMock.mockResolvedValue(unauthorized()); // every attempt 401s
    const refresh = jest.fn(async () => {
      setToken("still-bad");
      return true;
    });
    setRefreshHandler(refresh);

    await expect(api.get("/mp/customer/profile")).rejects.toMatchObject({ status: 401 });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2); // original + one replay, then stop
    expect(onLogout).toHaveBeenCalledTimes(1);
  });
});

describe("invalid / revoked refresh token → logout", () => {
  it("logs out when the refresh handler cannot get a fresh token", async () => {
    setToken("expired");
    fetchMock.mockResolvedValueOnce(unauthorized());
    const refresh = jest.fn(async () => false); // backend rejected the refresh (revoked/invalid)
    setRefreshHandler(refresh);

    await expect(api.get("/mp/customer/profile")).rejects.toMatchObject({ status: 401 });
    expect(onLogout).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1); // no replay when refresh fails
  });
});

describe("temporary network failure during refresh must not log out unnecessarily", () => {
  it("does not log out when the refresh handler recovers and the replay succeeds", async () => {
    setToken("expired");
    fetchMock
      .mockResolvedValueOnce(unauthorized())
      .mockResolvedValueOnce(res(200, { profile: "me" }));
    let call = 0;
    const refresh = jest.fn(async () => {
      call += 1;
      setToken("recovered"); // handler succeeded after a transient blip
      return true;
    });
    setRefreshHandler(refresh);

    await expect(api.get("/mp/customer/profile")).resolves.toEqual({ profile: "me" });
    expect(onLogout).not.toHaveBeenCalled();
    expect(call).toBe(1);
  });
});

describe("requests that must NOT trigger refresh/logout", () => {
  it("a 401 with no token (e.g. wrong OTP on login) does not refresh or log out", async () => {
    // no setToken -> unauthenticated
    fetchMock.mockResolvedValueOnce(unauthorized());
    const refresh = jest.fn(async () => true);
    setRefreshHandler(refresh);

    await expect(api.post("/mp/auth/otp/verify", { code: "000000" })).rejects.toMatchObject({
      status: 401,
    });
    expect(refresh).not.toHaveBeenCalled();
    expect(onLogout).not.toHaveBeenCalled();
  });

  it("skipAuthRefresh stops the refresh call itself from recursing on a 401", async () => {
    setToken("expired");
    fetchMock.mockResolvedValueOnce(unauthorized());
    const refresh = jest.fn(async () => true);
    setRefreshHandler(refresh);

    // The refresh/logout service calls pass skipAuthRefresh: true.
    await expect(
      api.post("/mp/auth/refresh", { refresh_token: "rt" }, { skipAuthRefresh: true }),
    ).rejects.toMatchObject({ status: 401 });
    expect(refresh).not.toHaveBeenCalled(); // no recursion
    expect(onLogout).not.toHaveBeenCalled();
  });
});

describe("single-flight logout guard", () => {
  it("fires onUnauthorized exactly once for several concurrent 401s", async () => {
    setToken("expired");
    fetchMock.mockResolvedValue(unauthorized());
    setRefreshHandler(async () => false); // re-auth impossible

    // Distinct paths so dedup does not collapse them — each independently 401s.
    const results = await Promise.allSettled([
      api.get("/mp/customer/profile"),
      api.get("/mp/customer/addresses"),
      api.get("/mp/customer/notifications"),
    ]);
    expect(results.every((r) => r.status === "rejected")).toBe(true);
    expect(onLogout).toHaveBeenCalledTimes(1); // bounced to login once, not three times
  });

  it("re-arms the logout guard after a new sign-in (setToken)", async () => {
    setToken("expired");
    fetchMock.mockResolvedValue(unauthorized());
    setRefreshHandler(async () => false);
    await expect(api.get("/mp/customer/profile")).rejects.toBeInstanceOf(ApiError);
    expect(onLogout).toHaveBeenCalledTimes(1);

    // Sign in again -> guard re-armed -> a later 401 can bounce once more.
    setToken("new-session");
    await expect(api.get("/mp/customer/profile")).rejects.toBeInstanceOf(ApiError);
    expect(onLogout).toHaveBeenCalledTimes(2);
  });
});
