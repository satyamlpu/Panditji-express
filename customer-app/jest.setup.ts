/* eslint-disable @typescript-eslint/no-require-imports */
// Global test setup: in-memory mocks for the native storage + navigation modules
// the auth layer and hooks depend on, so behavioral tests run without a device.

// (@testing-library/react-native v14 ships its matchers built-in — no extend-expect import.)

// --- expo-secure-store: in-memory keychain so SecureStore persistence is real
// within a test (set -> get round-trips) and inspectable. ---
jest.mock("expo-secure-store", () => {
  const store = new Map<string, string>();
  return {
    __store: store,
    getItemAsync: jest.fn(async (k: string) => (store.has(k) ? store.get(k)! : null)),
    setItemAsync: jest.fn(async (k: string, v: string) => {
      store.set(k, v);
    }),
    deleteItemAsync: jest.fn(async (k: string) => {
      store.delete(k);
    }),
  };
});

// --- AsyncStorage: the library's own jest mock (in-memory). ---
jest.mock("@react-native-async-storage/async-storage", () =>
  require("@react-native-async-storage/async-storage/jest/async-storage-mock"),
);

// --- expo-router: capture navigation + run focus effects like React Navigation
// (callback on focus/mount, cleanup on blur/unmount). ---
jest.mock("expo-router", () => {
  const React = require("react");
  return {
    router: { replace: jest.fn(), push: jest.fn(), back: jest.fn() },
    useFocusEffect: (cb: () => undefined | (() => void)) => {
      // Mirror @react-navigation's useFocusEffect closely enough for tests: run
      // the effect on mount and run its cleanup on unmount (= focus lost).
      React.useEffect(() => {
        const cleanup = cb();
        return cleanup;
      }, [cb]);
    },
    useRouter: () => ({ replace: jest.fn(), push: jest.fn(), back: jest.fn() }),
    useLocalSearchParams: () => ({}),
    usePathname: () => "/",
  };
});

// Keep test output focused on assertions, not expected console noise.
jest.spyOn(console, "warn").mockImplementation(() => {});
