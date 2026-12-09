/**
 * Google Play background-location gate.
 *
 * The OS background-location permission must NEVER be requested unless the user
 * has first seen the prominent in-app disclosure and tapped Allow. These tests
 * drive the real startJobTracking() flow against a mocked expo-location and
 * assert the request is made only when the disclosure callback resolves true.
 */
import * as Location from "expo-location";
import { startJobTracking, stopJobTracking } from "../locationTracking";

jest.mock("expo-task-manager", () => ({ defineTask: jest.fn() }));

jest.mock("expo-location", () => ({
  Accuracy: { High: 4 },
  requestForegroundPermissionsAsync: jest.fn(async () => ({ status: "granted", canAskAgain: true })),
  hasServicesEnabledAsync: jest.fn(async () => true),
  watchPositionAsync: jest.fn(async () => ({ remove: jest.fn() })),
  getBackgroundPermissionsAsync: jest.fn(async () => ({ status: "undetermined", canAskAgain: true })),
  requestBackgroundPermissionsAsync: jest.fn(async () => ({ status: "granted", canAskAgain: true })),
  hasStartedLocationUpdatesAsync: jest.fn(async () => false),
  startLocationUpdatesAsync: jest.fn(async () => undefined),
  stopLocationUpdatesAsync: jest.fn(async () => undefined),
}));

const mockLoc = Location as jest.Mocked<typeof Location>;

afterEach(async () => {
  await stopJobTracking();
  jest.clearAllMocks();
});

describe("background-location consent gate", () => {
  it("does NOT request background permission when the disclosure is declined", async () => {
    const handle = await startJobTracking({
      onFix: () => {},
      onStatus: () => {},
      confirmBackground: async () => false,
    });

    expect(mockLoc.requestBackgroundPermissionsAsync).not.toHaveBeenCalled();
    expect(mockLoc.startLocationUpdatesAsync).not.toHaveBeenCalled();
    expect(handle.background).toBe(false);
  });

  it("does NOT request background permission when no disclosure callback is provided", async () => {
    await startJobTracking({ onFix: () => {}, onStatus: () => {} });
    expect(mockLoc.requestBackgroundPermissionsAsync).not.toHaveBeenCalled();
  });

  it("requests background permission only after the disclosure is allowed", async () => {
    const confirmBackground = jest.fn(async () => true);
    const handle = await startJobTracking({
      onFix: () => {},
      onStatus: () => {},
      confirmBackground,
    });

    expect(confirmBackground).toHaveBeenCalledTimes(1);
    expect(mockLoc.requestBackgroundPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(mockLoc.startLocationUpdatesAsync).toHaveBeenCalledTimes(1);
    expect(handle.background).toBe(true);
  });

  it("skips the disclosure entirely when background permission is already granted", async () => {
    mockLoc.getBackgroundPermissionsAsync.mockResolvedValueOnce({
      status: "granted",
      canAskAgain: true,
    } as Location.LocationPermissionResponse);
    const confirmBackground = jest.fn(async () => true);

    await startJobTracking({ onFix: () => {}, onStatus: () => {}, confirmBackground });

    expect(confirmBackground).not.toHaveBeenCalled();
    expect(mockLoc.requestBackgroundPermissionsAsync).not.toHaveBeenCalled();
    expect(mockLoc.startLocationUpdatesAsync).toHaveBeenCalledTimes(1);
  });
});
