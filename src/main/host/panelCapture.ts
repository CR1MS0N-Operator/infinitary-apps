import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { COLOR_THEME_ATTRIBUTE, COLOR_THEME_SHEET } from "@shared/colorThemes";
import { app, BrowserWindow, type WebContents } from "electron";
import { frontWindows } from "../windows";
import { pngSize } from "./pageProtocol";
import {
  buildCaptureHtml,
  CAPTURE_WINDOW_BACKGROUND,
  type CaptureFrame,
  type CaptureTheme,
} from "./panelCaptureDocument";

/**
 * Photographs one docked side panel in one token theme.
 *
 * The picture is taken of a hidden window whose document is a copy of the
 * panel plus the page's CSS, with `data-theme` set only there. The live
 * window's theme attribute is never written: that write used to flash the
 * whole UI into the light theme (and back) on every `capture_panel`, because
 * the token files key `--bg-0` off `body`. The capture window is never shown:
 * it draws for the picture as a hidden capturer (`drawnPicture`).
 */

/** A rail animates its width open; the box is read until two reads agree, bounded. */
const CAPTURE_STABLE_POLL_MS = 80;
const CAPTURE_STABLE_MAX_POLLS = 30;

const captureWindows = new Set<BrowserWindow>();

type Box = { width: number; height: number; pending?: boolean };
/**
 * A framed panel's iframe, by the start of its address and its drawn size;
 * `auto` when the frame takes its document's height rather than filling the panel.
 */
type FramePlace = { prefix: string; width: number; height: number; auto?: boolean };
type Snapshot = {
  html: string;
  css: string;
  width: number;
  height: number;
  frames: FramePlace[];
  /** The window's color theme (docs/themes.md), or null for plain Dark or Light. */
  colorTheme: string | null;
  /** The window's color theme rule and the base it was laid on, or null for plain Dark or Light. */
  colorSheet: { rule: string; base: string | null } | null;
};

/**
 * The windows a capture may measure, in the order the panel element is
 * looked for in them: every front window, never one of the hidden capture
 * copies. There is no one right window up front: any of them can be the
 * one whose rails hold the panel, and the mount report capture's caller
 * reads says nothing about which window it came from, so the window is
 * chosen by what holds the element, not by `getAllWindows` order.
 */
function candidateWindows(): BrowserWindow[] {
  return frontWindows().filter((win) => !win.isDestroyed() && !captureWindows.has(win));
}

function panelMeasureScript(panelId: string): string {
  const id = JSON.stringify(panelId);
  return `(() => {
    const el = document.querySelector('[data-side-panel="' + CSS.escape(${id}) + '"]');
    if (!el) return null;
    const box = el.getBoundingClientRect();
    const pending = el.querySelector("[data-frame-mount-pending], iframe[data-frame-mount]:not([data-frame-drawn])") !== null;
    return { width: box.width, height: box.height, pending };
  })()`;
}

/**
 * Collects a document's CSS with its font files inlined, so the hidden capture
 * document needs no fetch. Shared by the window and each panel frame.
 */
const CSS_COLLECTOR = `
    const inlineFonts = async (css, base) => {
      const urls = new Set();
      for (const match of css.matchAll(/url\\(\\s*(['"]?)([^'")]+)\\1\\s*\\)/g)) {
        const url = match[2];
        if (!url || url.startsWith("data:")) continue;
        if (!/\\.(woff2?|ttf|otf)(\\?|$)/i.test(url)) continue;
        urls.add(url);
      }
      let out = css;
      for (const url of urls) {
        try {
          const absolute = new URL(url, base).href;
          const response = await fetch(absolute);
          if (!response.ok) continue;
          const bytes = new Uint8Array(await response.arrayBuffer());
          let binary = "";
          for (let i = 0; i < bytes.length; i += 0x8000) {
            binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
          }
          const data = "data:font/woff2;base64," + btoa(binary);
          out = out.split('url("' + url + '")').join('url("' + data + '")');
          out = out.split("url('" + url + "')").join('url("' + data + '")');
          out = out.split("url(" + url + ")").join('url("' + data + '")');
        } catch {
          // A font that will not inline falls back. The tokens still paint.
        }
      }
      return out;
    };
    const collectCss = async () => {
      if (window.__fmPanelCaptureCss) return window.__fmPanelCaptureCss;
      const sheets = [...document.styleSheets, ...(document.adoptedStyleSheets || [])];
      const chunks = [];
      for (const sheet of sheets) {
        let text = "";
        try {
          text = [...sheet.cssRules].map((rule) => rule.cssText).join("\\n");
        } catch {
          if (sheet.href) chunks.push('@import url("' + sheet.href + '");');
          continue;
        }
        chunks.push(await inlineFonts(text, sheet.href || document.baseURI));
      }
      window.__fmPanelCaptureCss = chunks.join("\\n");
      return window.__fmPanelCaptureCss;
    };
`;

/**
 * Markup of the docked panel, plus the page CSS with font files inlined so
 * the hidden document does not need to fetch them. Cached on the live page:
 * a capture asks for dark and then light, and the CSS does not change
 * between the two.
 */
function panelSnapshotScript(panelId: string): string {
  const id = JSON.stringify(panelId);
  return `(() => {
    const panelId = ${id};
    const el = document.querySelector('[data-side-panel="' + CSS.escape(panelId) + '"]');
    if (!el) return null;
    const box = el.getBoundingClientRect();
    const clone = el.cloneNode(true);
    // A framed panel draws in its own process: each of its frames is read
    // separately and set back in place of this marker.
    const frames = [];
    const live = [...el.querySelectorAll("iframe")];
    clone.querySelectorAll("iframe").forEach((node, i) => {
      const source = live[i];
      const src = source ? source.src : "";
      const at = src.indexOf("://");
      const end = at < 0 ? -1 : src.indexOf("/", at + 3);
      if (!source || end < 0) {
        node.remove();
        return;
      }
      const rect = source.getBoundingClientRect();
      const marker = document.createElement("div");
      marker.setAttribute("data-capture-frame", String(frames.length));
      frames.push({
        prefix: src.slice(0, end + 1),
        width: rect.width,
        height: rect.height,
        auto: source.style.height !== "100%",
      });
      node.replaceWith(marker);
    });
    clone.querySelectorAll("script, object, embed, link, meta").forEach((node) => node.remove());
    const html = clone.outerHTML;
${CSS_COLLECTOR}
    const colorTheme = document.body.getAttribute(${JSON.stringify(COLOR_THEME_ATTRIBUTE)});
    const sheet = document.getElementById(${JSON.stringify(COLOR_THEME_SHEET.id)});
    const colorSheet = sheet ? { rule: sheet.textContent || "", base: sheet.getAttribute(${JSON.stringify(COLOR_THEME_SHEET.base)}) } : null;
    return collectCss().then((css) => ({ html, css, width: box.width, height: box.height, frames, colorTheme, colorSheet }));
  })()`;
}

const FRAME_READ_SCRIPT = `(() => {
${CSS_COLLECTOR}
  const body = document.body ? document.body.cloneNode(true) : null;
  if (!body) return null;
  body.querySelectorAll("script, iframe, object, embed, link, meta").forEach((node) => node.remove());
  const height = document.body.getBoundingClientRect().height;
  return collectCss().then((css) => ({ css, bodyHtml: body.innerHTML, height }));
})()`;

/**
 * Each frame's document, and how much taller (or shorter) the panel is than
 * the window drew it. A frame out of sight - on a rail folded away for a
 * card - is throttled: its document lays out, but its height
 * report waits on an animation frame that never comes, so the iframe keeps
 * the height of whatever it drew last, or none for a version placed while
 * the rail was away. An auto-height frame is sized from its document here,
 * measured as the page measures itself (`resize` in frameScript.ts), so the
 * picture is the panel as it draws once the rail is back.
 */
async function readFrames(
  win: BrowserWindow,
  places: FramePlace[],
): Promise<{ frames: CaptureFrame[]; grow: number }> {
  const subtree = win.webContents.mainFrame.framesInSubtree;
  const frames: CaptureFrame[] = [];
  let grow = 0;
  for (const place of places) {
    const frame = subtree.find((candidate) => candidate.url.startsWith(place.prefix));
    const read = frame
      ? ((await frame.executeJavaScript(FRAME_READ_SCRIPT, true).catch(() => null)) as {
          css: string;
          bodyHtml: string;
          height: number;
        } | null)
      : null;
    const height = place.auto && read && read.height > 0 ? Math.ceil(read.height) : place.height;
    grow += height - place.height;
    frames.push({
      css: read?.css ?? "",
      bodyHtml: read?.bodyHtml ?? "",
      width: place.width,
      height,
    });
  }
  return { frames, grow };
}

/** One window's measure of the element, or null when its page holds none or cannot answer. */
async function measureIn(win: BrowserWindow, measure: string): Promise<Box | null> {
  return (await win.webContents.executeJavaScript(measure, true).catch(() => null)) as Box | null;
}

/**
 * The window whose page holds the panel element, with its measured box. Every
 * front window is asked, since a panel the capture is about lives in
 * whichever window drew it: the first window of `getAllWindows` is an
 * arbitrary pick, and measuring it alone refused a panel that another window
 * held while the mount report a crewmate heard said "drawn". The windows are
 * asked in order, so a caller's own order decides among windows that hold the
 * panel; each draws the same panel from the first mate's files.
 */
async function windowWithPanel(
  measure: string,
  windows: BrowserWindow[],
): Promise<{ win: BrowserWindow; box: Box } | null> {
  for (const win of windows) {
    if (win.isDestroyed()) continue;
    const box = await measureIn(win, measure);
    if (box && box.width >= 1 && box.height >= 1) return { win, box };
  }
  return null;
}

/**
 * Exported for its own test, which drives the selection with stand-in windows
 * instead of Electron's.
 */
export async function stablePanelBox(
  panelId: string,
  windows: () => BrowserWindow[] = candidateWindows,
): Promise<{ win: BrowserWindow; box: Box } | null> {
  const measure = panelMeasureScript(panelId);
  let order = windows();
  const first = await windowWithPanel(measure, order);
  if (!first) return null;
  let found = first;
  // A framed panel still opening draws nothing yet; a capture waits for it,
  // bounded. Each poll scans again: the element can leave one window or
  // appear in another while the rails move, and the capture follows the
  // window that holds it, so the picture and the mount report agree. The
  // window it found is asked first, so a steady panel costs one read a poll;
  // the count runs over the whole wait, never restarts, so a panel that keeps
  // changing windows cannot hold the capture open past its bound.
  for (let poll = 0; poll < CAPTURE_STABLE_MAX_POLLS; poll += 1) {
    await new Promise((resolve) => setTimeout(resolve, CAPTURE_STABLE_POLL_MS));
    order = [found.win, ...order.filter((win) => win !== found.win)];
    const next = await windowWithPanel(measure, order);
    if (!next) return null;
    const same =
      next.win === found.win &&
      !next.box.pending &&
      Math.round(next.box.width) === Math.round(found.box.width) &&
      Math.round(next.box.height) === Math.round(found.box.height);
    if (same) return next;
    found = next;
  }
  return found;
}

/**
 * The capture documents live in the app's own userData, never the shared
 * temp directory: each is removed once its picture is taken, and whatever a
 * killed process left there is cleared by the next process's first capture.
 */
let captureDir: Promise<string> | undefined;

function captureDocumentDir(): Promise<string> {
  captureDir ??= (async () => {
    const dir = join(app.getPath("userData"), "cache", "panel-capture");
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { recursive: true });
    return dir;
  })().catch((error: unknown) => {
    captureDir = undefined;
    throw error;
  });
  return captureDir;
}

/**
 * A picture of a frame the window draws after this call, never one from before.
 *
 * Electron's `capturePage` copies whichever frame the window drew last, and
 * asks for no new one. A window that has just loaded its document and laid
 * it out may not have drawn it yet: that copy is the bare window background,
 * a blank picture that reads as a broken panel. Chromium's own screenshot
 * command, which the task browser and Playwright use on hidden windows too,
 * makes the page draw a new frame and copies that frame once it is drawn. It
 * counts itself as a hidden capturer, so the window draws without appearing.
 */
async function drawnPicture(contents: WebContents): Promise<Buffer> {
  contents.debugger.attach("1.3");
  try {
    const shot = (await contents.debugger.sendCommand("Page.captureScreenshot", {
      format: "png",
    })) as { data: string };
    return Buffer.from(shot.data, "base64");
  } finally {
    if (contents.debugger.isAttached()) contents.debugger.detach();
  }
}

async function renderSnapshot(
  anchor: BrowserWindow,
  snapshot: Snapshot,
  frames: CaptureFrame[],
  theme: CaptureTheme,
): Promise<{ png: Buffer; width: number; height: number }> {
  const width = Math.max(1, Math.round(snapshot.width));
  const height = Math.max(1, Math.round(snapshot.height));
  const file = join(await captureDocumentDir(), `${randomUUID()}.html`);
  const shot = new BrowserWindow({
    show: false,
    x: anchor.getPosition()[0],
    y: anchor.getPosition()[1],
    width,
    height,
    useContentSize: true,
    frame: false,
    resizable: false,
    focusable: false,
    skipTaskbar: true,
    backgroundColor: CAPTURE_WINDOW_BACKGROUND[theme],
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
      backgroundThrottling: false,
    },
  });
  captureWindows.add(shot);
  try {
    await writeFile(
      file,
      buildCaptureHtml({
        css: snapshot.css,
        panelHtml: snapshot.html,
        frames,
        theme,
        colorTheme: snapshot.colorTheme,
        colorSheet: snapshot.colorSheet,
        width,
        height,
      }),
      "utf8",
    );
    await shot.loadFile(file);
    await shot.webContents.executeJavaScript(
      "document.fonts.ready.then(() => document.body.getBoundingClientRect().width)",
      true,
    );
    const png = await drawnPicture(shot.webContents);
    return { png, ...pngSize(png) };
  } finally {
    captureWindows.delete(shot);
    if (!shot.isDestroyed()) shot.destroy();
    await rm(file, { force: true }).catch(() => undefined);
  }
}

export async function captureDockedPanel(input: {
  panelId: string;
  theme: CaptureTheme;
}): Promise<{ png: Buffer; width: number; height: number } | null> {
  const found = await stablePanelBox(input.panelId);
  if (!found || found.win.isDestroyed()) return null;
  const win = found.win;
  const snapshot = (await win.webContents
    .executeJavaScript(panelSnapshotScript(input.panelId), true)
    .catch(() => null)) as Snapshot | null;
  if (!snapshot || snapshot.width < 1 || snapshot.height < 1) return null;
  const { frames, grow } = await readFrames(win, snapshot.frames ?? []);
  return renderSnapshot(
    win,
    { ...snapshot, height: Math.max(1, snapshot.height + grow) },
    frames,
    input.theme,
  );
}
