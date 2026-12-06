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

/** What the stand-in trees answer, so one test can walk the whole resolution order. */
const trees = {
  os: { kind: "empty" } as { kind: string; hit?: unknown },
  web: undefined as unknown,
};

vi.mock("./linuxOsTree", () => ({
  hitTestOsTree: vi.fn(async () => trees.os),
}));

vi.mock("./webSurface", () => ({
  windowsAt: (windows: readonly unknown[]) => windows,
  hitTestWebContents: vi.fn(async () => trees.web),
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

  /**
   * The overlay window the newest session opened, whose keys a test feeds in.
   * A key pressed after the session ended reaches a closed window, exactly as
   * a real one's listener would.
   */
  const overlay = () =>
    (BrowserWindow.getAllWindows() as unknown as FakeOverlay[]).at(-1) as FakeOverlay;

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

  it("the order is the app's own tree, then the operating system's, then the region", async () => {
    trees.os = { kind: "empty" };
    trees.web = undefined;
    // A Linux session asks the operating system's tree, which answers that it
    // names nothing here.
    picker = new ElementPicker({
      linux: true,
      ownWindows: () => [],
      deliver: (capture, png) => delivered.push({ capture, ...(png ? { png } : {}) }),
    });
    await picker.start();
    await picker.pickAt({ x: 500, y: 400 });
    expect(delivered.at(-1)?.capture).toMatchObject({
      resolution: "region",
      fallback: "tree-empty",
    });

    // With no window of the app's own holding the point, the operating
    // system's tree is the next answer.
    trees.os = {
      kind: "hit",
      hit: { application: "Text Editor", tree: [{ role: "button", name: "Save" }] },
    };
    await picker.start();
    await picker.pickAt({ x: 500, y: 400 });
    expect(delivered.at(-1)?.capture).toMatchObject({
      resolution: "os-tree",
      application: "Text Editor",
    });
    expect(delivered.at(-1)?.capture.tree?.[0]).toMatchObject({ role: "button", name: "Save" });

    // A window of the app's own that holds the point answers first, and the
    // operating system's tree is never asked.
    trees.os = { kind: "empty" };
    trees.web = {
      application: "Infinitary",
      tree: [{ role: "button", name: "Send it" }],
      clientBox: { x: 10, y: 10, width: 40, height: 20 },
    };
    const visible = {
      isDestroyed: () => false,
      isVisible: () => true,
      isFocused: () => true,
      id: 8,
      getBounds: () => ({ x: 0, y: 0, width: 1920, height: 1080 }),
      webContents: { isDestroyed: () => false },
    };
    picker = new ElementPicker({
      linux: true,
      ownWindows: () => [visible as never],
      deliver: (capture, png) => delivered.push({ capture, ...(png ? { png } : {}) }),
    });
    await picker.start();
    await picker.pickAt({ x: 500, y: 400 });
    expect(delivered.at(-1)?.capture).toMatchObject({ resolution: "chromium" });
    // The page's box is offset by where the window sits, so a reader measures
    // the same screen points the pointer was in.
    expect(delivered.at(-1)?.capture.box).toMatchObject({ x: 10, y: 10, width: 40, height: 20 });
    trees.web = undefined;
  });

  it("a pick during resolution is not taken twice", async () => {
    await picker.start();
    const first = picker.pickAt({ x: 500, y: 400 });
    const second = picker.pickAt({ x: 600, y: 400 });
    await Promise.all([first, second]);
    expect(delivered).toHaveLength(1);
  });

  // The rule, in one sentence: one session hands the composer at most one
  // capture and then closes, whatever order the captain's actions come in.
  it("every order of a session's actions hands at most one capture and closes it", async () => {
    const actions = ["pick", "pick", "cancel", "escape"] as const;
    const outcome = async (
      sequence: readonly (typeof actions)[number][],
    ): Promise<{ captures: number; open: boolean }> => {
      const before = delivered.length;
      const own = new ElementPicker({
        linux: false,
        ownWindows: () => [],
        deliver: (capture, png) => delivered.push({ capture, ...(png ? { png } : {}) }),
      });
      const started = own.start();
      for (const action of sequence) {
        await started;
        if (action === "escape") overlay().press("Escape");
        else if (action === "cancel") own.cancel();
        else void own.pickAt({ x: 500, y: 400 });
        await Promise.resolve();
      }
      await vi.waitFor(() => expect(own.active).toBe(false));
      return { captures: delivered.length - before, open: own.active };
    };
    let cases = 0;
    for (let length = 1; length <= 4; length++) {
      for (let n = 0; n < actions.length ** length; n++) {
        const sequence: (typeof actions)[number][] = [];
        let left = n;
        for (let place = 0; place < length; place++) {
          sequence.push(actions[left % actions.length] as (typeof actions)[number]);
          left = Math.floor(left / actions.length);
        }
        cases++;
        const now = await outcome(sequence);
        expect({ sequence, ...now }).toMatchObject({
          sequence,
          captures: expect.any(Number),
          open: false,
        });
        expect(now.captures).toBeLessThanOrEqual(1);
      }
    }
    expect(cases).toBe(4 + 16 + 64 + 256);
  });
});
