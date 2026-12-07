/**
 * Behavioral tests for availability-related primitives:
 *   - Geolocation fallback (src/lib/location.ts): getCurrentCoord maps every
 *     permission/position/error state to a graceful LocationResult (never throws).
 *   - Activity lock (src/lib/updates/activityLock.tsx): the mechanism UpdateGate
 *     reads to SUPPRESS OTA reloads/prompts during a protected activity
 *     (payment/booking/offer/navigation/puja/tracking/auth), reference-counted
 *     and always released on unmount.
 */
import React from "react";
import { act, render } from "@testing-library/react-native";
import * as Location from "expo-location";

import {
  ActivityLockProvider,
  ProtectedActivity,
  useActivityLock,
  useIsLocked,
} from "../updates/activityLock";
import { FALLBACK_COORD, getCurrentCoord } from "../location";

// --- expo-location mock, controllable per test (jest.mock is hoisted above the imports) ---
jest.mock("expo-location", () => ({
  PermissionStatus: { GRANTED: "granted", DENIED: "denied", UNDETERMINED: "undetermined" },
  Accuracy: { Balanced: 3 },
  requestForegroundPermissionsAsync: jest.fn(),
  getForegroundPositionAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
  getForegroundPermissionsAsync: jest.fn(),
}));

describe("geolocation fallback (getCurrentCoord)", () => {
  it("returns live GPS coordinates when permission is granted", async () => {
    (Location.requestForegroundPermissionsAsync as jest.Mock).mockResolvedValue({
      status: "granted",
      canAskAgain: true,
    });
    (Location.getCurrentPositionAsync as jest.Mock).mockResolvedValue({
      coords: { latitude: 19.07, longitude: 72.87, accuracy: 12 },
    });
    const r = await getCurrentCoord();
    expect(r).toEqual({ ok: true, coord: { lat: 19.07, lng: 72.87 }, accuracy: 12 });
  });

  it("reports 'denied' when the user declined but can be asked again", async () => {
    (Location.requestForegroundPermissionsAsync as jest.Mock).mockResolvedValue({
      status: "denied",
      canAskAgain: true,
    });
    expect(await getCurrentCoord()).toEqual({ ok: false, reason: "denied" });
  });

  it("reports 'blocked' when the user must enable it in Settings", async () => {
    (Location.requestForegroundPermissionsAsync as jest.Mock).mockResolvedValue({
      status: "denied",
      canAskAgain: false,
    });
    expect(await getCurrentCoord()).toEqual({ ok: false, reason: "blocked" });
  });

  it("reports 'unavailable' (never throws) when the location lookup errors", async () => {
    (Location.requestForegroundPermissionsAsync as jest.Mock).mockResolvedValue({
      status: "granted",
      canAskAgain: true,
    });
    (Location.getCurrentPositionAsync as jest.Mock).mockRejectedValue(new Error("services off"));
    expect(await getCurrentCoord()).toEqual({ ok: false, reason: "unavailable" });
  });

  it("exposes a neutral regional fallback coordinate for the nearby query", () => {
    expect(FALLBACK_COORD).toEqual({ lat: 26.4499, lng: 80.3319 });
  });
});

// --- Activity-lock harness: a Readout exposes useIsLocked; Holders acquire the
// lock while mounted. Mounting/unmounting Holders models entering/leaving a
// protected activity. ---
let setKeys: React.Dispatch<React.SetStateAction<string[]>>;
const lockedRef: { current: boolean } = { current: false };

function Readout() {
  lockedRef.current = useIsLocked();
  return null;
}
function Holder({ lockKey }: { lockKey: string }) {
  useActivityLock(lockKey, true);
  return null;
}
function Scenario() {
  const [keys, setK] = React.useState<string[]>([]);
  setKeys = setK;
  return (
    <ActivityLockProvider>
      <Readout />
      {keys.map((k, i) => (
        <Holder key={`${k}-${i}`} lockKey={k} />
      ))}
    </ActivityLockProvider>
  );
}

async function mountScenario() {
  await act(async () => {
    render(<Scenario />);
    await Promise.resolve();
  });
}
async function setActive(keys: string[]) {
  await act(async () => {
    setKeys(keys);
    await Promise.resolve();
  });
}

describe("activity lock — OTA reload/prompt suppression", () => {
  beforeEach(() => {
    lockedRef.current = false;
  });

  it("is unlocked when no protected activity is active", async () => {
    await mountScenario();
    expect(lockedRef.current).toBe(false);
  });

  it("locks while a protected activity (payment) is active and unlocks when it ends", async () => {
    await mountScenario();
    await setActive([ProtectedActivity.Payment]);
    expect(lockedRef.current).toBe(true); // UpdateGate would render null → no reload
    await setActive([]); // activity ends (screen unmounts)
    expect(lockedRef.current).toBe(false); // deferred surface may reappear now
  });

  it("stays locked until the LAST holder of a key releases (reference counted)", async () => {
    await mountScenario();
    // Two concurrent holders of the same activity (e.g. re-entrant booking flow).
    await setActive([ProtectedActivity.Booking, ProtectedActivity.Booking]);
    expect(lockedRef.current).toBe(true);
    await setActive([ProtectedActivity.Booking]); // release one
    expect(lockedRef.current).toBe(true); // still held by the other
    await setActive([]); // release the last
    expect(lockedRef.current).toBe(false);
  });

  it("stays locked while ANY of several distinct protected activities is active", async () => {
    await mountScenario();
    await setActive([ProtectedActivity.Payment, ProtectedActivity.Tracking]);
    expect(lockedRef.current).toBe(true);
    await setActive([ProtectedActivity.Tracking]); // payment done, tracking continues
    expect(lockedRef.current).toBe(true);
    await setActive([]);
    expect(lockedRef.current).toBe(false);
  });

  it("covers every documented protected activity", async () => {
    await mountScenario();
    for (const key of Object.values(ProtectedActivity)) {
      await setActive([key]);
      expect(lockedRef.current).toBe(true);
      await setActive([]);
      expect(lockedRef.current).toBe(false);
    }
  });
});
