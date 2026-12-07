/**
 * Behavioral tests for the screen-lifecycle data hooks:
 *   - useFocusResource: load on focus, cancel on blur/unmount, stale-response
 *     protection, cache preservation on failed refetch, foreground-resume.
 *   - usePolling: run-now + non-overlapping self-scheduling, stop on unmount.
 *
 * These exercise real focus/blur, AppState and timer behavior via a rendered
 * probe component + fake timers, not mocked return values. `cleanup()` unmounts
 * the tree, which fires the focus-effect teardown (= screen blur / unmount).
 *
 * The partner app's useFocusResource exposes { data, reload, setData } with no
 * `error` flag — a failed refetch keeps the last good data and a failed FIRST
 * load seeds the fallback — so these assert data shape only.
 */
import React from "react";
import { act, cleanup, render } from "@testing-library/react-native";
import { AppState, type AppStateStatus } from "react-native";

import { useFocusResource } from "../useFocusResource";
import { usePolling } from "../usePolling";

/** Render a hook inside a real component (in act) and expose its latest value. */
async function mountProbe<T>(useHook: () => T): Promise<{ current: T }> {
  const ref: { current: T } = { current: undefined as unknown as T };
  function Probe() {
    ref.current = useHook();
    return null;
  }
  await act(async () => {
    render(<Probe />);
    await Promise.resolve();
  });
  return ref;
}

describe("useFocusResource — focus lifecycle", () => {
  it("loads once when the screen gains focus", async () => {
    const fetcher = jest.fn(async () => ["a", "b"]);
    const ref = await mountProbe(() => useFocusResource(fetcher, { fallback: [] }));
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(ref.current.data).toEqual(["a", "b"]);
  });

  it("aborts the in-flight request when the screen loses focus (unmount/blur)", async () => {
    let captured: AbortSignal | undefined;
    const fetcher = jest.fn((signal: AbortSignal) => {
      captured = signal;
      return new Promise<string[]>(() => {}); // never settles
    });
    await mountProbe(() => useFocusResource(fetcher));
    expect(captured!.aborted).toBe(false);
    await act(async () => cleanup());
    expect(captured!.aborted).toBe(true); // cancelled on blur/unmount
  });

  it("drops a stale (superseded) response — a newer reload wins", async () => {
    let resolveFocus!: (v: string[]) => void;
    const fetcher = jest
      .fn<Promise<string[]>, [AbortSignal]>()
      .mockImplementationOnce(() => new Promise((r) => (resolveFocus = r))) // slow focus load (id 1)
      .mockImplementationOnce(async () => ["new"]); // reload (id 2) lands first
    const ref = await mountProbe(() => useFocusResource(fetcher, { fallback: [] }));

    await act(async () => {
      await ref.current.reload(); // id 2 commits "new"
    });
    expect(ref.current.data).toEqual(["new"]);

    await act(async () => {
      resolveFocus(["old"]); // id 1 resolves LATE — must be ignored
      await Promise.resolve();
    });
    expect(ref.current.data).toEqual(["new"]); // not overwritten by the stale load
  });

  it("keeps the last good data (does NOT wipe) when a refetch fails", async () => {
    const fetcher = jest
      .fn<Promise<string[]>, [AbortSignal]>()
      .mockResolvedValueOnce(["a"]) // first focus load OK
      .mockRejectedValueOnce(new Error("network")); // refetch fails
    const ref = await mountProbe(() => useFocusResource(fetcher, { fallback: [] }));
    expect(ref.current.data).toEqual(["a"]);

    await act(async () => {
      await ref.current.reload();
    });
    expect(ref.current.data).toEqual(["a"]); // preserved, not replaced by []
  });

  it("seeds the fallback only when the FIRST load fails (nothing to show yet)", async () => {
    const fetcher = jest.fn(async () => {
      throw new Error("network");
    });
    const ref = await mountProbe(() => useFocusResource(fetcher, { fallback: [] }));
    expect(ref.current.data).toEqual([]); // fallback seeded for the empty state
  });

  it("refetches on return to the foreground while focused (resume recovery)", async () => {
    let changeHandler: ((s: AppStateStatus) => void) | undefined;
    const spy = jest
      .spyOn(AppState, "addEventListener")
      .mockImplementation(((_ev: string, cb: (s: AppStateStatus) => void) => {
        changeHandler = cb;
        return { remove: jest.fn() };
      }) as typeof AppState.addEventListener);
    const fetcher = jest.fn(async () => ["x"]);
    await mountProbe(() => useFocusResource(fetcher));
    expect(fetcher).toHaveBeenCalledTimes(1);

    await act(async () => {
      changeHandler!("active"); // app returns to foreground
      await Promise.resolve();
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
    spy.mockRestore();
  });
});

describe("usePolling — non-overlapping self-scheduling", () => {
  afterEach(() => jest.useRealTimers());

  it("runs immediately, then once per interval, never overlapping", async () => {
    jest.useFakeTimers();
    let active = 0;
    let maxConcurrent = 0;
    const cb = jest.fn(async () => {
      active += 1;
      maxConcurrent = Math.max(maxConcurrent, active);
      await Promise.resolve();
      active -= 1;
    });
    await mountProbe(() => usePolling(cb, 1000, true));
    expect(cb).toHaveBeenCalledTimes(1); // immediate run

    await act(async () => {
      await jest.advanceTimersByTimeAsync(1000);
    });
    expect(cb).toHaveBeenCalledTimes(2);

    await act(async () => {
      await jest.advanceTimersByTimeAsync(1000);
    });
    expect(cb).toHaveBeenCalledTimes(3);
    expect(maxConcurrent).toBe(1); // cycles never overlap
  });

  it("stops scheduling after unmount and aborts the cycle's signal", async () => {
    jest.useFakeTimers();
    let captured: AbortSignal | undefined;
    const cb = jest.fn(async (signal: AbortSignal) => {
      captured = signal;
    });
    await mountProbe(() => usePolling(cb, 1000, true));
    const callsBefore = cb.mock.calls.length;
    await act(async () => cleanup());
    expect(captured!.aborted).toBe(true);

    await act(async () => {
      await jest.advanceTimersByTimeAsync(5000);
    });
    expect(cb).toHaveBeenCalledTimes(callsBefore); // no further ticks
  });

  it("does not run at all while disabled", async () => {
    jest.useFakeTimers();
    const cb = jest.fn(async () => {});
    await mountProbe(() => usePolling(cb, 1000, false));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(5000);
    });
    expect(cb).not.toHaveBeenCalled();
  });
});
