import { hideKeys } from "@core/keyFormats";
import type { ElementNode } from "@shared/elementPicking";
import type { BrowserWindow, WebContents } from "electron";

/**
 * The chromium half of the picker's resolution (docs/element-picking.md): a
 * point inside one of the app's own windows resolves through that page's own
 * DOM and accessibility tree, read over the debugger the window already
 * trusts, so an element of Infinitary itself - or of any page it hosts -
 * resolves to its role, name, selector and ancestry at full fidelity.
 * Nothing is sent to the page: the reads are observational only.
 */

export type WebHit = {
  application: string;
  windowTitle?: string;
  pageUrl?: string;
  tree: ElementNode[];
  /** The element's box in the window's client coordinates, in points. */
  clientBox?: { x: number; y: number; width: number; height: number };
};

type Debuggee = Pick<WebContents, "debugger" | "getTitle" | "getURL" | "isDestroyed">;

function pointInWindow(win: BrowserWindow, point: { x: number; y: number }): boolean {
  const bounds = win.getBounds();
  return (
    point.x >= bounds.x &&
    point.x < bounds.x + bounds.width &&
    point.y >= bounds.y &&
    point.y < bounds.y + bounds.height
  );
}

/**
 * The visible app windows holding the point, the focused one first. Windows
 * the picker itself owns are never surfaces: they are marked by the caller.
 */
export function windowsAt(
  windows: readonly BrowserWindow[],
  point: { x: number; y: number },
  except: ReadonlySet<number>,
): BrowserWindow[] {
  const hits = windows.filter(
    (win) =>
      !win.isDestroyed() && win.isVisible() && !except.has(win.id) && pointInWindow(win, point),
  );
  return hits.sort((a, b) => Number(b.isFocused()) - Number(a.isFocused()));
}

/** A CSS path to the node, readable but not load-bearing: segment per ancestor, nth-of-type for place. */
const SELECTOR_SCRIPT = `function selector() {
  const parts = [];
  let node = this;
  let guard = 0;
  while (node && node.nodeType === 1 && guard < 12) {
    let part = node.tagName.toLowerCase();
    if (node.id) {
      part += "#" + node.id;
      parts.unshift(part);
      break;
    }
    const parent = node.parentElement;
    if (parent) {
      const siblings = Array.from(parent.children).filter((c) => c.tagName === node.tagName);
      if (siblings.length > 1) part += ":nth-of-type(" + (siblings.indexOf(node) + 1) + ")";
    }
    parts.unshift(part);
    node = parent;
    guard++;
  }
  return parts.join(" > ");
}
selector()`;

/** The node's box in viewport points, and its zoom factor for screen conversion. */
const RECT_SCRIPT = `function rect() {
  const r = this.getBoundingClientRect();
  return { x: r.x, y: r.y, width: r.width, height: r.height, zoom: window.devicePixelRatio ? 1 : 1 };
}
rect()`;

/** The node's ancestors as roles and names, nearest first, the document last. */
const ANCESTRY_SCRIPT = `function ancestry() {
  const out = [];
  let node = this.parentElement;
  let guard = 0;
  while (node && guard < 12) {
    const role = node.getAttribute("role") || node.tagName.toLowerCase();
    const label = node.getAttribute("aria-label") || "";
    out.push({ role, name: label, id: node.id || "" });
    node = node.parentElement;
    guard++;
  }
  return out;
}
ancestry()`;

type CdpAxNode = {
  role?: { value?: string };
  name?: { value?: string };
  description?: { value?: string };
};

/**
 * Read the element under `point` in `contents`, in the window's own
 * coordinates. Answers undefined when the point lands on no document element
 * or the page cannot be read - the caller falls back down its order, never
 * dead-ending the pick.
 */
export async function hitTestWebContents(
  contents: Debuggee,
  client: { x: number; y: number },
): Promise<WebHit | undefined> {
  if (contents.isDestroyed()) return undefined;
  const dbg = contents.debugger;
  // A pick attaches only for its own reading and lets go when done, so the
  // window is never left debugging because someone pointed at it; one that
  // was already attached by its own owner is left as it was.
  const attachedHere = !dbg.isAttached();
  try {
    if (attachedHere) dbg.attach("1.3");
    const send = (method: string, params?: object) =>
      dbg.sendCommand(method, params) as Promise<never>;
    await send("DOM.enable");
    // The document must be loaded before a location resolves to a node.
    await send("DOM.getDocument", { depth: 0 });
    const located = (await send("DOM.getNodeForLocation", {
      x: Math.round(client.x),
      y: Math.round(client.y),
    })) as { backendNodeId?: number };
    if (!located.backendNodeId) return undefined;
    const ax = (await send("Accessibility.getPartialAXTree", {
      backendNodeId: located.backendNodeId,
      fetchRelatives: false,
    })) as { nodes?: CdpAxNode[] };
    const resolved = (await send("DOM.resolveNode", {
      backendNodeId: located.backendNodeId,
    })) as { object: { objectId: string } };
    const callOn = async (expression: string) => {
      const answer = (await send("Runtime.callFunctionOn", {
        objectId: resolved.object.objectId,
        functionDeclaration: expression,
        returnByValue: true,
      })) as { result?: { value?: unknown } };
      return answer.result?.value;
    };
    const rect = (await callOn(RECT_SCRIPT)) as
      | { x: number; y: number; width: number; height: number }
      | undefined;
    const selector = (await callOn(SELECTOR_SCRIPT)) as string | undefined;
    const ancestry =
      ((await callOn(ANCESTRY_SCRIPT)) as
        | { role: string; name: string; id: string }[]
        | undefined) ?? [];
    const domId = /#([^#\s]+)$/.exec(selector ?? "")?.[1];
    const axNode = ax.nodes?.[0];
    const tree: ElementNode[] = [];
    tree.push({
      role: axNode?.role?.value ?? "element",
      ...(axNode?.name?.value ? { name: hideKeys(axNode.name.value).slice(0, 240) } : {}),
      ...(axNode?.description?.value
        ? { description: axNode.description.value.slice(0, 480) }
        : {}),
      ...(selector ? { selector: selector.slice(0, 1024) } : {}),
      ...(domId ? { domId: domId.slice(0, 240) } : {}),
    });
    for (const ancestor of ancestry) {
      tree.push({
        role: ancestor.role.slice(0, 64),
        ...(ancestor.name ? { name: hideKeys(ancestor.name).slice(0, 240) } : {}),
        ...(ancestor.id ? { domId: ancestor.id.slice(0, 240) } : {}),
      });
    }
    const url = contents.getURL();
    return {
      application: "Infinitary",
      windowTitle: contents.getTitle() || undefined,
      ...(url && !url.startsWith("devtools://") ? { pageUrl: hideKeys(url.slice(0, 2048)) } : {}),
      tree,
      ...(rect && rect.width > 0 && rect.height > 0
        ? {
            clientBox: {
              x: rect.x,
              y: rect.y,
              width: rect.width,
              height: rect.height,
            },
          }
        : {}),
    };
  } catch {
    return undefined;
  } finally {
    try {
      if (attachedHere && dbg.isAttached()) dbg.detach();
    } catch {
      // A window gone mid-pick has no debugger left to detach.
    }
  }
}
