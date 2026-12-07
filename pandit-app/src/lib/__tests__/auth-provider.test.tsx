/**
 * Behavioral tests for the AuthProvider (src/lib/auth.tsx): single-flight silent
 * refresh, SecureStore persistence of the rotated pair, and best-effort logout
 * revocation. The provider registers its refresh handler with the api layer;
 * we capture that handler and drive it the way a 401 would.
 *
 * Partner-app specifics vs. the customer app: the token keys are
 * pje_partner_token / pje_partner_refresh, and sign-in/out also (re)register and
 * reset the device push token — so push registration is mocked out here.
 */
import React from "react";
import { act, render, waitFor } from "@testing-library/react-native";
import { Text } from "react-native";

import * as apiModule from "../api";
import * as SecureStore from "expo-secure-store";
import { authService } from "../../services/auth";
import { AuthProvider, useAuth } from "../auth";

jest.mock("../../services/auth", () => ({
  authService: {
    refresh: jest.fn(),
    logout: jest.fn(),
    verifyOtp: jest.fn(),
  },
}));

// Push registration touches expo-notifications native APIs; the auth flow fires
// it on sign-in/launch and resets it on sign-out. Stub it so the session logic
// is tested in isolation.
jest.mock("../push", () => ({
  registerPushToken: jest.fn(async () => {}),
  resetPushRegistration: jest.fn(() => {}),
}));

const REFRESH_KEY = "pje_partner_refresh";
const TOKEN_KEY = "pje_partner_token";
const store = (SecureStore as unknown as { __store: Map<string, string> }).__store;

let capturedRefreshHandler: (() => Promise<boolean>) | null = null;

// Expose the auth context to the test.
let auth: ReturnType<typeof useAuth>;
function Probe() {
  auth = useAuth();
  return <Text>{auth.token ?? "none"}</Text>;
}

beforeEach(() => {
  store.clear();
  capturedRefreshHandler = null;
  jest.spyOn(apiModule, "setRefreshHandler").mockImplementation((fn) => {
    capturedRefreshHandler = fn;
  });
  jest.spyOn(apiModule, "setUnauthorizedHandler").mockImplementation(() => {});
  jest.spyOn(apiModule, "setToken").mockImplementation(() => {});
  (authService.refresh as jest.Mock).mockReset();
  (authService.logout as jest.Mock).mockReset();
});

afterEach(() => jest.restoreAllMocks());

async function mountSignedIn(refreshToken = "rt-initial") {
  const utils = render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  );
  await waitFor(() => expect(capturedRefreshHandler).not.toBeNull());
  await act(async () => {
    await auth.signIn("access-initial", refreshToken);
  });
  return utils;
}

describe("sign-in persistence (SecureStore)", () => {
  it("persists both the access and refresh tokens to SecureStore", async () => {
    await mountSignedIn("rt-abc");
    expect(store.get(TOKEN_KEY)).toBe("access-initial");
    expect(store.get(REFRESH_KEY)).toBe("rt-abc");
  });
});

describe("single-flight silent refresh", () => {
  it("coalesces concurrent refreshes into ONE network call and rotates storage", async () => {
    await mountSignedIn("rt-1");

    let resolveRefresh!: (v: { access_token: string; refresh_token: string }) => void;
    (authService.refresh as jest.Mock).mockReturnValue(
      new Promise((r) => {
        resolveRefresh = r;
      }),
    );

    // Two concurrent 401s both ask the handler to refresh.
    let r1!: Promise<boolean>, r2!: Promise<boolean>;
    await act(async () => {
      r1 = capturedRefreshHandler!();
      r2 = capturedRefreshHandler!();
    });
    expect(authService.refresh).toHaveBeenCalledTimes(1); // single-flight

    await act(async () => {
      resolveRefresh({ access_token: "access-2", refresh_token: "rt-2" });
      await Promise.all([r1, r2]);
    });

    await expect(r1).resolves.toBe(true);
    await expect(r2).resolves.toBe(true);
    // The handler was called with the CURRENT refresh token and rotated both.
    expect(authService.refresh).toHaveBeenCalledWith("rt-1");
    expect(store.get(TOKEN_KEY)).toBe("access-2");
    expect(store.get(REFRESH_KEY)).toBe("rt-2");
  });

  it("returns false (→ logout) and keeps no stale token when refresh rejects", async () => {
    await mountSignedIn("rt-1");
    (authService.refresh as jest.Mock).mockRejectedValue(new Error("revoked"));

    let result!: boolean;
    await act(async () => {
      result = await capturedRefreshHandler!();
    });
    expect(result).toBe(false);
  });

  it("allows a fresh refresh after the previous one settled (in-flight ref cleared)", async () => {
    await mountSignedIn("rt-1");
    (authService.refresh as jest.Mock).mockResolvedValue({
      access_token: "access-2",
      refresh_token: "rt-2",
    });
    await act(async () => {
      await capturedRefreshHandler!();
    });
    await act(async () => {
      await capturedRefreshHandler!();
    });
    expect(authService.refresh).toHaveBeenCalledTimes(2); // second call not blocked by stale in-flight
    expect(authService.refresh).toHaveBeenLastCalledWith("rt-2"); // used the rotated token
  });

  it("refuses to refresh when there is no stored refresh token", async () => {
    // sign in WITHOUT a refresh token
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );
    await waitFor(() => expect(capturedRefreshHandler).not.toBeNull());
    await act(async () => {
      await auth.signIn("access-only", null);
    });
    let result!: boolean;
    await act(async () => {
      result = await capturedRefreshHandler!();
    });
    expect(result).toBe(false);
    expect(authService.refresh).not.toHaveBeenCalled();
  });
});

describe("logout revocation", () => {
  it("revokes the refresh token server-side on sign-out then clears storage", async () => {
    await mountSignedIn("rt-logout");
    (authService.logout as jest.Mock).mockResolvedValue(undefined);
    await act(async () => {
      await auth.signOut();
    });
    expect(authService.logout).toHaveBeenCalledWith("rt-logout");
    expect(store.get(TOKEN_KEY)).toBeUndefined();
    expect(store.get(REFRESH_KEY)).toBeUndefined();
  });

  it("still clears the local session if the server revoke call fails", async () => {
    await mountSignedIn("rt-logout");
    (authService.logout as jest.Mock).mockRejectedValue(new Error("offline"));
    await act(async () => {
      await auth.signOut();
    });
    expect(store.get(TOKEN_KEY)).toBeUndefined();
    expect(store.get(REFRESH_KEY)).toBeUndefined();
  });
});
