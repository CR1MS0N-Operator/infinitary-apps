import { describe, expect, it } from "vitest";
import { windowsAt } from "./webSurface";

/**
 * `windowsAt` reads only Electron shapes, so a stand-in window answers what
 * the real one would: the order is what a pick depends on, never the pixels.
 */
function window(overrides: {
  id: number;
  bounds: { x: number; y: number; width: number; height: number };
  visible?: boolean;
  focused?: boolean;
}) {
  return {
    id: overrides.id,
    isDestroyed: () => false,
    isVisible: () => overrides.visible ?? true,
    isFocused: () => overrides.focused ?? false,
    getBounds: () => overrides.bounds,
  } as never;
}

describe("windowsAt", () => {
  const main = window({ id: 1, bounds: { x: 0, y: 0, width: 1200, height: 800 } });
  const other = window({ id: 2, bounds: { x: 1300, y: 0, width: 800, height: 600 } });

  it("finds the window holding the point", () => {
    expect(windowsAt([main, other], { x: 100, y: 100 }, new Set())).toEqual([main]);
    expect(windowsAt([main, other], { x: 1400, y: 100 }, new Set())).toEqual([other]);
  });

  it("finds nothing outside every window", () => {
    expect(windowsAt([main], { x: 1250, y: 100 }, new Set())).toEqual([]);
  });

  it("excludes the picker's own overlays, even when they cover the point", () => {
    expect(windowsAt([main, other], { x: 100, y: 100 }, new Set([1]))).toEqual([]);
  });

  it("prefers the focused window when two overlap", () => {
    const behind = window({ id: 3, bounds: { x: 0, y: 0, width: 1200, height: 800 } });
    const front = window({
      id: 4,
      bounds: { x: 0, y: 0, width: 1200, height: 800 },
      focused: true,
    });
    expect(windowsAt([behind, front], { x: 100, y: 100 }, new Set())).toEqual([front, behind]);
  });

  it("never lists a hidden window", () => {
    const hidden = window({
      id: 5,
      bounds: { x: 0, y: 0, width: 1200, height: 800 },
      visible: false,
    });
    expect(windowsAt([hidden], { x: 100, y: 100 }, new Set())).toEqual([]);
  });
});
