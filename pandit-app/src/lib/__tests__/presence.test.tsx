/**
 * Behavioral tests for partner-presence primitives:
 *   - presenceStore (src/lib/presenceStore.ts): the dependency-free store for the
 *     partner's INTENDED online/offline choice — set/get and subscriber fan-out.
 *   - PresenceProvider (src/lib/presence.tsx): the app-level heartbeat lifecycle
 *     that keeps an intentionally-online partner fresh — immediate beat, fixed
 *     cadence, foreground-resume beat, and teardown on sign-out. This is what
 *     stops "switched tab / minimised / came back" from silently dropping a
 *     partner out of discovery.
 *   - activityLock (src/lib/updates/activityLock.tsx): the reference-counted lock
 *     UpdateGate reads to suppress OTA reloads during a protected activity.
 */
import React from "react";
import { act, render } from "@testing-library/react-native";
import { AppState, type AppStateStatus } from "react-native";

import {
  getIntendedOnline,
  setIntendedOnline,
  subscribeIntent,
} from "../presenceStore";
import { PresenceProvider } from "../presence";
import { partnerService } from "../../services/partner";
import {
  ActivityLockProvider,
  ProtectedActivity,
  useActivityLock,
  useIsLocked,
} from "../updates/activityLock";

// Partner token drives PresenceProvider's effects; controlled per test.
let mockToken: string | null = null;
jest.mock("../auth", () => ({
  useAuth: () => ({
    token: mockToken,
    loading: false,
    signIn: jest.fn(),
    signOut: jest.fn(),
  }),
}));

jest.mock("../../services/partner", () => ({
  partnerService: {
    profile: jest.fn(),
    heartbeat: jest.fn(),
  },
}));

const profileMock = partnerService.profile as jest.Mock;
const heartbeatMock = partnerService.heartbeat as jest.Mock;

beforeEach(() => {
  mockToken = null;
  setIntendedOnline(false); // reset the module-global store
  profileMock.mockReset();
  heartbeatMock.mockReset();
  heartbeatMock.mockResolvedValue(undefined);
  profileMock.mockResolvedValue({ availability: "offline" });
});

describe("presenceStore — intended availability", () => {
  it("defaults to offline", () => {
    expect(getIntendedOnline()).toBe(false);
  });

  it("flips the stored intent and notifies subscribers only on change", () => {
    const seen: boolean[] = [];
    const unsub = subscribeIntent((online) => seen.push(online));

    setIntendedOnline(true);
    setIntendedOnline(true); // no-op: value unchanged, no extra notification
    setIntendedOnline(false);

    expect(getIntendedOnline()).toBe(false);
    expect(seen).toEqual([true, false]); // coalesced, fired once per real change
    unsub();
  });

  it("stops notifying after unsubscribe", () => {
    const seen: boolean[] = [];
    const unsub = subscribeIntent((online) => seen.push(online));
    setIntendedOnline(true);
    unsub();
    setIntendedOnline(false);
    expect(seen).toEqual([true]); // the post-unsubscribe change was not delivered
  });
});

describe("PresenceProvider — heartbeat lifecycle", () => {
  afterEach(() => jest.useRealTimers());

  async function mount() {
    let utils!: ReturnType<typeof render>;
    await act(async () => {
      utils = render(<PresenceProvider>{null}</PresenceProvider>);
      await Promise.resolve();
    });
    return utils;
  }

  it("sends an immediate heartbeat on sign-in while intended-online", async () => {
    mockToken = "partner-token";
    setIntendedOnline(true); // partner already chose online before this mount
    profileMock.mockResolvedValue({ availability: "online" });
    await mount();
    expect(heartbeatMock).toHaveBeenCalledTimes(1); // the immediate beat
  });

  it("does NOT heartbeat while intended-offline", async () => {
    jest.useFakeTimers();
    mockToken = "partner-token";
    setIntendedOnline(false);
    profileMock.mockResolvedValue({ availability: "offline" });
    await act(async () => {
      render(<PresenceProvider>{null}</PresenceProvider>);
      await Promise.resolve();
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(120_000); // well past the 45s cadence
    });
    expect(heartbeatMock).not.toHaveBeenCalled();
  });

  it("beats again on the fixed cadence while intended-online", async () => {
    jest.useFakeTimers();
    mockToken = "partner-token";
    setIntendedOnline(true);
    profileMock.mockResolvedValue({ availability: "online" });
    await act(async () => {
      render(<PresenceProvider>{null}</PresenceProvider>);
      await Promise.resolve();
    });
    expect(heartbeatMock).toHaveBeenCalledTimes(1); // immediate
    await act(async () => {
      await jest.advanceTimersByTimeAsync(45_000); // one cadence (HEARTBEAT_INTERVAL_MS)
    });
    expect(heartbeatMock).toHaveBeenCalledTimes(2);
  });

  it("sends an immediate heartbeat on return to the foreground", async () => {
    let changeHandler: ((s: AppStateStatus) => void) | undefined;
    const spy = jest
      .spyOn(AppState, "addEventListener")
      .mockImplementation(((_ev: string, cb: (s: AppStateStatus) => void) => {
        changeHandler = cb;
        return { remove: jest.fn() };
      }) as typeof AppState.addEventListener);
    mockToken = "partner-token";
    setIntendedOnline(true);
    profileMock.mockResolvedValue({ availability: "online" });
    await mount();
    expect(heartbeatMock).toHaveBeenCalledTimes(1); // immediate on mount

    await act(async () => {
      changeHandler!("active"); // app foregrounded
      await Promise.resolve();
    });
    expect(heartbeatMock).toHaveBeenCalledTimes(2);
    spy.mockRestore();
  });

  it("stops the heartbeat loop and clears intent on sign-out", async () => {
    jest.useFakeTimers();
    // A stateful harness re-renders PresenceProvider when the token flips, so the
    // provider's [token] effects tear down and re-run exactly as on a real
    // sign-out (RNTL v14's render() exposes no rerender()).
    let flip!: (t: string | null) => void;
    function TokenHarness() {
      const [, setN] = React.useState(0);
      flip = (t) => {
        mockToken = t;
        setN((n) => n + 1);
      };
      return <PresenceProvider>{null}</PresenceProvider>;
    }
    // Deterministic AppState subscription so teardown's sub.remove() is safe.
    const spy = jest
      .spyOn(AppState, "addEventListener")
      .mockImplementation((() => ({ remove: jest.fn() })) as typeof AppState.addEventListener);

    mockToken = "partner-token";
    setIntendedOnline(true);
    profileMock.mockResolvedValue({ availability: "online" });
    await act(async () => {
      render(<TokenHarness />);
      await Promise.resolve();
    });
    expect(heartbeatMock).toHaveBeenCalledTimes(1);

    // Sign out: token clears -> provider tears down the loop and clears intent.
    await act(async () => {
      flip(null);
      await Promise.resolve();
    });
    expect(getIntendedOnline()).toBe(false); // seed effect cleared intent

    const callsAfterSignOut = heartbeatMock.mock.calls.length;
    await act(async () => {
      await jest.advanceTimersByTimeAsync(120_000);
    });
    expect(heartbeatMock).toHaveBeenCalledTimes(callsAfterSignOut); // no further beats
    spy.mockRestore();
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

  it("locks while a protected activity (offer) is active and unlocks when it ends", async () => {
    await mountScenario();
    await setActive([ProtectedActivity.Offer]);
    expect(lockedRef.current).toBe(true); // UpdateGate would render null → no reload
    await setActive([]); // activity ends (screen unmounts)
    expect(lockedRef.current).toBe(false); // deferred surface may reappear now
  });

  it("stays locked until the LAST holder of a key releases (reference counted)", async () => {
    await mountScenario();
    await setActive([ProtectedActivity.Booking, ProtectedActivity.Booking]);
    expect(lockedRef.current).toBe(true);
    await setActive([ProtectedActivity.Booking]); // release one
    expect(lockedRef.current).toBe(true); // still held by the other
    await setActive([]); // release the last
    expect(lockedRef.current).toBe(false);
  });

  it("stays locked while ANY of several distinct protected activities is active", async () => {
    await mountScenario();
    await setActive([ProtectedActivity.Navigation, ProtectedActivity.Tracking]);
    expect(lockedRef.current).toBe(true);
    await setActive([ProtectedActivity.Tracking]); // navigation done, tracking continues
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
