import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Which window a capture measures: `capture_panel` photographs the panel in a
 * window that verifiably holds the panel element, never the first window of
 * `getAllWindows`, whose order is arbitrary. More than one main window can be
 * open (one beside a command, one beside the first mate's own); the older
 * pick measured a window that may never have drawn the panel and refused
 * while the mount report read "drawn on the left rail". These stand in for
 * Electron windows: `executeJavaScript` answers from what each fake page
 * holds, the way the real measure script answers from the live page. The
 * capture's rail wait runs on fake timers, so no test sleeps.
 */

vi.mock("electron", () => ({
  app: { getPath: () => "/tmp/panel-capture-test" },
  BrowserWindow: class {},
}));
vi.mock("../windows", () => ({ frontWindows: () => [] }));
vi.mock("./pageProtocol", () => ({ pngSize: () => ({ width: 0, height: 0 }) }));

// The module under test is imported once, after the mocks.
const { stablePanelBox } = await import("./panelCapture");

type Box = { width: number; height: number; pending?: boolean };
type FakeWindow = {
  destroyed: boolean;
  holds: Box | null;
  measured: number;
  isDestroyed: () => boolean;
  webContents: {
    executeJavaScript: (script: string, userGesture?: boolean) => Promise<unknown>;
  };
};

function fakeWindow(box: Box | null): FakeWindow {
  const win: FakeWindow = {
    destroyed: false,
    holds: box,
    measured: 0,
    isDestroyed() {
      return win.destroyed;
    },
    webContents: {
      executeJavaScript: async () => {
        win.measured += 1;
        return win.holds;
      },
    },
  };
  return win;
}

/** The windows a capture is handed, in the order it asks them. */
const windowsOf = (wins: FakeWindow[]) => () => wins as never[];

afterEach(() => {
  vi.useRealTimers();
});

describe("stablePanelBox", () => {
  it("measures the window that holds the panel, not the first window", async () => {
    const empty = fakeWindow(null);
    const holder = fakeWindow({ width: 280, height: 120 });
    const found = await stablePanelBox("crucible", windowsOf([empty, holder]));
    expect(found?.win).toBe(holder);
    expect(found?.box).toEqual({ width: 280, height: 120 });
    expect(empty.measured).toBeGreaterThan(0);
  });

  it("declines when no window holds the panel", async () => {
    const found = await stablePanelBox("crucible", windowsOf([fakeWindow(null), fakeWindow(null)]));
    expect(found).toBeNull();
  });

  it("finds the panel in a later front window when the earlier ones have none at all", async () => {
    const last = fakeWindow({ width: 300, height: 200 });
    const found = await stablePanelBox("crucible", windowsOf([fakeWindow(null), last]));
    expect(found?.win).toBe(last);
  });

  it("skips a window whose page cannot answer instead of failing the scan", async () => {
    const dying = fakeWindow({ width: 280, height: 120 });
    dying.webContents.executeJavaScript = async () => {
      throw new Error("Render frame was disposed");
    };
    const holder = fakeWindow({ width: 280, height: 120 });
    const found = await stablePanelBox("crucible", windowsOf([dying, holder]));
    expect(found?.win).toBe(holder);
  });

  it("skips a window whose box is too small to photograph, as a collapsed panel's", async () => {
    const collapsed = fakeWindow({ width: 280, height: 0 });
    const holder = fakeWindow({ width: 280, height: 120 });
    const found = await stablePanelBox("crucible", windowsOf([collapsed, holder]));
    expect(found?.win).toBe(holder);
  });

  it("waits out a pending frame until two reads agree", async () => {
    vi.useFakeTimers();
    const holder = fakeWindow({ width: 280, height: 120, pending: true });
    const promise = stablePanelBox("crucible", windowsOf([holder]));
    // The first read holds the box but its frame has not drawn yet.
    await vi.advanceTimersByTimeAsync(120);
    expect(holder.measured).toBeGreaterThan(1);
    holder.holds = { width: 280, height: 140 };
    await vi.advanceTimersByTimeAsync(200);
    const found = await promise;
    expect(found?.box.height).toBe(140);
    expect(found?.win).toBe(holder);
  });

  it("follows the panel into another window instead of refusing mid-scan", async () => {
    vi.useFakeTimers();
    // The first window keeps drawing a frame that has not settled, so the
    // scan is still polling when the element leaves it.
    const first = fakeWindow({ width: 280, height: 120, pending: true });
    const second = fakeWindow(null);
    const promise = stablePanelBox("crucible", windowsOf([first, second]));
    await vi.advanceTimersByTimeAsync(120);
    first.holds = null;
    second.holds = { width: 280, height: 120 };
    await vi.advanceTimersByTimeAsync(200);
    const found = await promise;
    expect(found?.win).toBe(second);
  });
});
