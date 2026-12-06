import { randomUUID } from "node:crypto";
import type { ElementCapture, ScreenBox } from "@shared/elementPicking";
import * as m from "@shared/i18n/messages.generated";
import { BrowserWindow, type Display, desktopCapturer, screen } from "electron";
import { hitTestOsTree } from "./linuxOsTree";
import { hitTestWebContents, windowsAt } from "./webSurface";

/**
 * The pick session (docs/element-picking.md). The captain's key or command
 * freezes the desktop: each display is photographed once, and a fullscreen
 * window on it paints that frozen frame, so what the captain points at is
 * exactly what they saw - on every compositor, with no transparency or
 * always-on-top tricks a Wayland session refuses. The windows take exactly
 * one click, or a keyboard crosshair moved with the arrows and confirmed
 * with Enter; input never reaches what lies under them. Escape ends the
 * session with nothing captured.
 *
 * The point resolves down a fixed order - the app's own windows through
 * their own accessibility tree, other applications through the operating
 * system's tree, and everywhere a region, which always works - and the
 * capture lands in the composer's row as a chip the captain reviews before
 * anything reaches an agent. The screenshot of the element is cropped from
 * the same frozen frame, never a second capture of a desktop that moved on.
 */

export type PickerDeps = {
  /** What a capture carries into the composer, delivered whole with its picture. */
  /** Where a finished capture is announced: the shell window's page, which chips it. */
  deliver: (capture: ElementCapture, png?: Buffer) => void;
  /** The app's own top-level windows, for the chromium resolution order. */
  ownWindows: () => readonly BrowserWindow[];
  linux: boolean;
};

export type FrozenFrame = {
  display: Display;
  png: Buffer;
  width: number;
  height: number;
};

const CROSSHAIR_STEP = 16;
const CROSSHAIR_STEP_FAST = 64;
/** Picture edges longer than this are scaled down to it: memory, not fidelity, is the constraint. */
const FRAME_EDGE_MAX = 2560;

/** The frozen frame of each display, or undefined where the compositor gives no picture. */
export async function freezeDisplays(): Promise<Map<number, FrozenFrame>> {
  const frames = new Map<number, FrozenFrame>();
  try {
    const displays = screen.getAllDisplays();
    const biggest = displays.reduce(
      (edge, display) => Math.max(edge, display.bounds.width, display.bounds.height),
      1024,
    );
    const sources = await desktopCapturer.getSources({
      types: ["screen"],
      thumbnailSize: {
        width: Math.min(FRAME_EDGE_MAX, Math.ceil(biggest * 2)),
        height: Math.min(FRAME_EDGE_MAX, Math.ceil(biggest * 2)),
      },
    });
    for (const display of displays) {
      const source =
        sources.find((candidate) => String(candidate.display_id) === String(display.id)) ??
        (displays.length === 1 ? sources[0] : undefined);
      if (!source || source.thumbnail.isEmpty()) continue;
      const size = source.thumbnail.getSize();
      frames.set(display.id, {
        display,
        png: source.thumbnail.toPNG(),
        width: size.width,
        height: size.height,
      });
    }
  } catch {
    // No frame is no pick surface on that display: the window falls back to a dark cover.
  }
  return frames;
}

/** Crop the frozen frame to the element's box with room around it, answering PNG bytes. */
export async function cropFrozenFrame(
  frame: FrozenFrame,
  box: ScreenBox,
): Promise<{ png: Buffer; width: number; height: number } | undefined> {
  try {
    const { nativeImage } = await import("electron");
    const image = nativeImage.createFromBuffer(frame.png);
    if (image.isEmpty()) return undefined;
    const bounds = frame.display.bounds;
    const perPointX = frame.width / bounds.width;
    const perPointY = frame.height / bounds.height;
    const margin = 48;
    const minEdge = 160;
    const left = Math.max(bounds.x, box.x - margin);
    const top = Math.max(bounds.y, box.y - margin);
    const right = Math.min(
      bounds.x + bounds.width,
      Math.max(box.x + box.width + margin, box.x + minEdge),
    );
    const bottom = Math.min(
      bounds.y + bounds.height,
      Math.max(box.y + box.height + margin, box.y + minEdge),
    );
    const crop = {
      x: Math.round((left - bounds.x) * perPointX),
      y: Math.round((top - bounds.y) * perPointY),
      width: Math.max(1, Math.round((right - left) * perPointX)),
      height: Math.max(1, Math.round((bottom - top) * perPointY)),
    };
    crop.width = Math.min(crop.width, frame.width - crop.x);
    crop.height = Math.min(crop.height, frame.height - crop.y);
    if (crop.width < 2 || crop.height < 2) return undefined;
    let cropped = image.crop(crop);
    const edge = Math.max(crop.width, crop.height);
    if (edge > 1600) {
      const ratio = 1600 / edge;
      cropped = cropped.resize({
        width: Math.max(1, Math.round(crop.width * ratio)),
        height: Math.max(1, Math.round(crop.height * ratio)),
        quality: "good",
      });
    }
    const size = cropped.getSize();
    return { png: cropped.toPNG(), width: size.width, height: size.height };
  } catch {
    return undefined;
  }
}

/** The overlay page: the frozen frame full-bleed, a hint, a crosshair; a click navigates to the pick scheme the main process listens for. */
function overlayHtml(hint: string, frameDataUrl: string | undefined): string {
  const safeHint = hint.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const background = frameDataUrl
    ? `background-image:url("${frameDataUrl}");background-size:100% 100%;background-color:#111`
    : `background:#18181c`;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;width:100%;height:100%;overflow:hidden;cursor:crosshair;${background}}
#shade{position:fixed;inset:0;background:rgba(10,10,14,.18)}
#hint{position:fixed;top:18px;left:50%;transform:translateX(-50%);padding:8px 16px;border-radius:999px;
background:rgba(20,20,24,.85);color:#f0f0f2;font:13px system-ui,sans-serif;pointer-events:none;white-space:nowrap}
#cross{position:fixed;width:26px;height:26px;margin:-13px 0 0 -13px;border:2px solid #ff5566;border-radius:50%;
pointer-events:none;display:none;box-shadow:0 0 0 2px rgba(0,0,0,.35)}
#cross::after{content:"";position:absolute;inset:9px;background:#ff5566;border-radius:50%}
</style></head><body>
<div id="shade"></div><div id="hint">${safeHint}</div><div id="cross"></div>
<script>
const cross=document.getElementById("cross");
addEventListener("mousemove",e=>{cross.style.display="block";cross.style.left=e.clientX+"px";cross.style.top=e.clientY+"px"});
addEventListener("mousedown",e=>{e.preventDefault();location.href="inf-pick://at/"+Math.round(e.clientX)+"/"+Math.round(e.clientY)});
</script></body></html>`;
}

export class ElementPicker {
  private session:
    | {
        overlays: { win: BrowserWindow; display: Display }[];
        frames: Map<number, FrozenFrame>;
        crosshair: { x: number; y: number };
        resolving: boolean;
      }
    | undefined;

  constructor(private readonly deps: PickerDeps) {}

  get active(): boolean {
    return this.session !== undefined;
  }

  /** The windows this session opened, so they are never surfaces themselves. */
  overlayIds(): Set<number> {
    return new Set((this.session?.overlays ?? []).map(({ win }) => win.id));
  }

  /** Start a session; busy is a quiet no-op, since the first session already answers the command. */
  async start(): Promise<void> {
    if (this.session) return;
    const displays = screen.getAllDisplays();
    if (displays.length === 0) return;
    const frames = await freezeDisplays();
    const cursor = screen.getCursorScreenPoint();
    this.session = {
      overlays: [],
      frames,
      crosshair: { x: cursor.x, y: cursor.y },
      resolving: false,
    };
    const session = this.session;
    for (const display of displays) {
      const frame = frames.get(display.id);
      const dataUrl = frame ? `data:image/png;base64,${frame.png.toString("base64")}` : undefined;
      const win = new BrowserWindow({
        x: display.bounds.x,
        y: display.bounds.y,
        width: display.bounds.width,
        height: display.bounds.height,
        frame: false,
        hasShadow: false,
        resizable: false,
        movable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        skipTaskbar: true,
        alwaysOnTop: true,
        show: false,
        webPreferences: {
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          spellcheck: false,
        },
      });
      win.setAlwaysOnTop(true, "screen-saver");
      win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      win.webContents.on("will-navigate", (event, url) => {
        event.preventDefault();
        const at = /^inf-pick:\/\/at\/(-?\d+)\/(-?\d+)/.exec(url);
        if (at) {
          const bounds = win.getBounds();
          void this.pickAt({
            x: bounds.x + Number(at[1]),
            y: bounds.y + Number(at[2]),
          });
        }
      });
      win.webContents.on("before-input-event", (event, input) => {
        if (input.type !== "keyDown") return;
        event.preventDefault();
        this.key(input.key, input.shift);
      });
      win.once("closed", () => {
        if (this.session) this.cancel();
      });
      void win
        .loadURL(
          `data:text/html;charset=utf-8,${encodeURIComponent(overlayHtml(m.elementPickHint(), dataUrl))}`,
        )
        .then(() => {
          if (!win.isDestroyed() && this.session === session) {
            win.show();
            win.focus();
          }
        })
        .catch(() => {});
      session.overlays.push({ win, display });
    }
  }

  /** End the session with nothing captured. */
  cancel(): void {
    const session = this.session;
    this.session = undefined;
    for (const { win } of session?.overlays ?? []) {
      if (!win.isDestroyed()) win.destroy();
    }
  }

  private key(key: string, shift: boolean): void {
    const session = this.session;
    if (!session || session.resolving) return;
    if (key === "Escape") {
      this.cancel();
      return;
    }
    if (key === "Enter") {
      void this.pickAt({ x: session.crosshair.x, y: session.crosshair.y });
      return;
    }
    const step = shift ? CROSSHAIR_STEP_FAST : CROSSHAIR_STEP;
    const move = (
      {
        ArrowLeft: [-step, 0],
        ArrowRight: [step, 0],
        ArrowUp: [0, -step],
        ArrowDown: [0, step],
      } as const
    )[key as "ArrowLeft"] as [number, number] | undefined;
    if (!move) return;
    session.crosshair.x += move[0];
    session.crosshair.y += move[1];
    const display = screen.getDisplayNearestPoint({
      x: session.crosshair.x,
      y: session.crosshair.y,
    });
    session.crosshair.x = Math.max(
      display.bounds.x,
      Math.min(display.bounds.x + display.bounds.width - 1, session.crosshair.x),
    );
    session.crosshair.y = Math.max(
      display.bounds.y,
      Math.min(display.bounds.y + display.bounds.height - 1, session.crosshair.y),
    );
    for (const { win } of session.overlays) {
      if (win.isDestroyed()) continue;
      const bounds = win.getBounds();
      const local = { x: session.crosshair.x - bounds.x, y: session.crosshair.y - bounds.y };
      const inside =
        local.x >= 0 && local.y >= 0 && local.x < bounds.width && local.y < bounds.height;
      void win.webContents
        .executeJavaScript(
          `(()=>{const c=document.getElementById("cross");if(c){c.style.display=${inside ? '"block"' : '"none"'};c.style.left="${local.x}px";c.style.top="${local.y}px";}})();void 0`,
          true,
        )
        .catch(() => {});
    }
  }

  /** The one click or Enter: resolve the point and end the session whatever the outcome. */
  async pickAt(point: { x: number; y: number }): Promise<void> {
    const session = this.session;
    if (!session || session.resolving) return;
    session.resolving = true;
    try {
      const resolved = await this.resolve(point);
      const display = screen.getDisplayNearestPoint(point);
      const frame = session.frames.get(display.id);
      const crop = frame ? await cropFrozenFrame(frame, resolved.box) : undefined;
      if (crop) {
        resolved.picture = { width: crop.width, height: crop.height };
      }
      const capture: ElementCapture = { ...resolved, id: randomUUID().slice(0, 12) };
      this.deps.deliver(capture, crop?.png);
    } finally {
      this.cancel();
    }
  }

  /** The fixed order: the app's own surfaces, the operating system's tree, the region. */
  private async resolve(point: { x: number; y: number }): Promise<Omit<ElementCapture, "id">> {
    const at = Date.now();
    const fallbackBox = (box?: ScreenBox): ScreenBox =>
      box ?? { x: point.x - 1, y: point.y - 1, width: 2, height: 2 };

    const hits = windowsAt(this.deps.ownWindows(), point, this.overlayIds());
    for (const win of hits) {
      const bounds = win.getBounds();
      const client = { x: point.x - bounds.x, y: point.y - bounds.y };
      const hit = await hitTestWebContents(win.webContents, client);
      if (hit) {
        // The page's client coordinates are the window's own points, offset
        // by where the window sits: the box every reader measures in screen points.
        const box = hit.clientBox
          ? {
              x: hit.clientBox.x + bounds.x,
              y: hit.clientBox.y + bounds.y,
              width: hit.clientBox.width,
              height: hit.clientBox.height,
            }
          : undefined;
        return {
          resolution: "chromium",
          application: hit.application,
          ...(hit.windowTitle ? { windowTitle: hit.windowTitle } : {}),
          ...(hit.pageUrl ? { pageUrl: hit.pageUrl } : {}),
          tree: hit.tree,
          box: fallbackBox(box),
          picture: { width: 1, height: 1 },
          at,
        };
      }
      // The window held the point but named nothing - its chrome, a dead
      // page. The OS tree may still name the window itself, so fall through
      // rather than stopping.
    }

    if (this.deps.linux) {
      const answer = await hitTestOsTree(point);
      if (answer.kind === "hit") {
        return {
          resolution: "os-tree",
          ...(answer.hit.application ? { application: answer.hit.application } : {}),
          ...(answer.hit.windowTitle ? { windowTitle: answer.hit.windowTitle } : {}),
          tree: answer.hit.tree,
          box: fallbackBox(answer.hit.tree[0]?.box),
          picture: { width: 1, height: 1 },
          at,
        };
      }
      return {
        resolution: "region",
        fallback: answer.kind === "empty" ? "tree-empty" : "no-tree",
        box: fallbackBox(),
        picture: { width: 1, height: 1 },
        at,
      };
    }

    return {
      resolution: "region",
      fallback: "no-tree",
      box: fallbackBox(),
      picture: { width: 1, height: 1 },
      at,
    };
  }
}
