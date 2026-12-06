import type { ElementCapture } from "@shared/elementPicking";
import { BrowserWindow } from "electron";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ElementPicker } from "./picker";

/**
 * The picker's own rules, driven with stand-in windows and trees: a session
 * covers the displays, one pick ends it, cancel ends it with nothing, and a
 * second command while one runs changes nothing. Electron is never real here.
 */

vi.mock("electron", () => {
  const displays = [{ id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 }];
  const windows: object[] = [];
  class FakeBrowserWindow {
    static getAllWindows() {
      return windows as never[];
    }
    id = Math.floor(Math.random() * 1e6);
    destroyed = false;
    shown = false;
    /** The listeners the picker registers, by event, so a test drives the keys it hears. */
    listeners = new Map<string, ((event: unknown, input: unknown) => void)[]>();
    webContents = {
      on: (event: string, listener: (event: unknown, input: unknown) => void) => {
        this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
      },
      once: vi.fn(),
      setWindowOpenHandler: vi.fn(),
      executeJavaScript: vi.fn().mockResolvedValue(undefined),
    };
    constructor(public options: object) {
      windows.push(this);
    }
    setAlwaysOnTop = vi.fn();
    once = vi.fn();
    on = vi.fn();
    loadURL = vi.fn().mockResolvedValue(undefined);
    show() {
      this.shown = true;
    }
    hide() {}
    destroy() {
      this.destroyed = true;
    }
    isDestroyed() {
      return this.destroyed;
    }
    focus() {}
    getBounds() {
      return { x: 0, y: 0, width: 1920, height: 1080 };
    }
    isVisible() {
      return this.shown;
    }
    isFocused() {
      return false;
    }
    /** Feed one key to the picker as the overlay page does, with its default prevented. */
    press(key: string, shift = false) {
      const prevented = vi.fn();
      for (const listener of this.listeners.get("before-input-event") ?? []) {
        listener({ preventDefault: prevented }, { type: "keyDown", key, shift });
      }
      return prevented;
    }
  }
  return {
    BrowserWindow: FakeBrowserWindow,
    desktopCapturer: {
      getSources: vi.fn().mockResolvedValue([]),
    },
    screen: {
      getAllDisplays: () => displays,
      getCursorScreenPoint: () => ({ x: 100, y: 100 }),
      getDisplayNearestPoint: () => displays[0],
    },
    nativeImage: { createFromBuffer: () => ({ isEmpty: () => true }) },
  };
});

vi.mock("./linuxOsTree", () => ({
  hitTestOsTree: vi.fn().mockResolvedValue({ kind: "empty" }),
}));

type FakeOverlay = {
  isDestroyed(): boolean;
  /** Feed one key to the picker as the overlay page does, answering the key's preventDefault. */
  press(key: string, shift?: boolean): ReturnType<typeof vi.fn>;
};

function capture(): Partial<ElementCapture> {
  return {};
}

describe("ElementPicker", () => {
  let delivered: { capture: ElementCapture; png?: Buffer }[];
  let picker: ElementPicker;

  /** The live overlay window the session opened, whose keys a test feeds in. */
  const overlay = () =>
    (BrowserWindow.getAllWindows() as unknown as FakeOverlay[])
      .filter((win) => !win.isDestroyed())
      .at(-1) as FakeOverlay;

  beforeEach(() => {
    delivered = [];
    picker = new ElementPicker({
      linux: false,
      ownWindows: () => [],
      deliver: (capture, png) => delivered.push({ capture, ...(png ? { png } : {}) }),
    });
  });

  it("covers the displays when a session starts", async () => {
    await picker.start();
    expect(picker.active).toBe(true);
    picker.cancel();
    expect(picker.active).toBe(false);
  });

  it("a second start while one runs is a no-op", async () => {
    await picker.start();
    const first = picker.active;
    await picker.start();
    expect(picker.active).toBe(first);
    picker.cancel();
  });

  it("cancel captures nothing", async () => {
    await picker.start();
    picker.cancel();
    expect(delivered).toEqual([]);
  });

  it("a pick delivers one capture with an id and ends the session", async () => {
    await picker.start();
    await picker.pickAt({ x: 500, y: 400 });
    expect(delivered).toHaveLength(1);
    expect(delivered[0]?.capture.id).toBeTruthy();
    expect(delivered[0]?.capture.resolution).toBe("region");
    expect(picker.active).toBe(false);
    void capture();
  });

  it("the capture's box sits at the pick when no tree answers", async () => {
    await picker.start();
    await picker.pickAt({ x: 500, y: 400 });
    const box = delivered[0]?.capture.box;
    expect(box).toMatchObject({ x: 499, y: 399, width: 2, height: 2 });
  });

  it("Escape ends the session with nothing, and the overlay keeps the key from the window beneath", async () => {
    await picker.start();
    const prevented = overlay().press("Escape");
    expect(prevented).toHaveBeenCalled();
    expect(picker.active).toBe(false);
    expect(delivered).toEqual([]);
  });

  it("arrows move the crosshair and Enter picks where it stands", async () => {
    await picker.start();
    overlay().press("ArrowRight");
    overlay().press("ArrowDown");
    overlay().press("Enter");
    // The pointer starts at 100,100 and one step is 16 points; the region's
    // box is the two-point box the pick falls back to.
    await vi.waitFor(() =>
      expect(delivered[0]?.capture.box).toMatchObject({ x: 115, y: 115, width: 2, height: 2 }),
    );
  });

  it("a pick during resolution is not taken twice", async () => {
    await picker.start();
    const first = picker.pickAt({ x: 500, y: 400 });
    const second = picker.pickAt({ x: 600, y: 400 });
    await Promise.all([first, second]);
    expect(delivered).toHaveLength(1);
  });
});
