import { execFile } from "node:child_process";
import { hostEnv } from "@core/hostEnv";
import type { ElementNode, ScreenBox } from "@shared/elementPicking";

/**
 * The Linux half of the picker's OS-tree resolution (docs/element-picking.md):
 * the desktop's accessibility tree, read through AT-SPI by a python3 process
 * the machine already keeps - the AT-SPI python binding is part of the
 * desktop, never a dependency the app installs. A machine without python3 or
 * the binding answers `unavailable`, and the pick falls back to a region
 * rather than failing.
 *
 * The query is hit-testing by walk: AT-SPI exposes no point lookup across
 * applications, so the helper walks every application's tree depth-first and
 * reports the deepest element whose screen extents hold the point, with its
 * ancestors. Coordinates are whatever the compositor reports, global desktop
 * coordinates where it keeps them.
 */

export type OsTreeHit = {
  application?: string;
  windowTitle?: string;
  /** The element, innermost first, then its ancestors outermost last, the window itself among them. */
  tree: ElementNode[];
};

export type OsTreeAnswer =
  | { kind: "hit"; hit: OsTreeHit }
  | { kind: "empty" }
  | { kind: "unavailable"; why: string };

/** The deepest box first when two nested elements both hold the point: the smaller one is innermost. */
function area(box: ScreenBox): number {
  return box.width * box.height;
}

/** The helper script, fed to `python3 -c` so no file ships inside the packaged app. */
const QUERY_SCRIPT = `
import json, sys
x, y = int(sys.argv[1]), int(sys.argv[2])
try:
    import gi
    gi.require_version("Atspi", "2.0")
    from gi.repository import Atspi
except Exception as e:
    print(json.dumps({"kind": "unavailable", "why": "the desktop's AT-SPI python binding is missing"}))
    sys.exit(0)

def walk(node, point, depth):
    if depth > 64 or node is None:
        return None
    try:
        comp = node
        try:
            ext = comp.get_extents(Atspi.CoordType.SCREEN)
        except Exception:
            ext = None
        if ext is not None and ext.width > 0 and ext.height > 0:
            inside = ext.x <= point[0] < ext.x + ext.width and ext.y <= point[1] < ext.y + ext.height
        else:
            inside = False
        best = None
        if inside:
            try:
                count = node.get_child_count()
            except Exception:
                count = 0
            count = min(count, 400)
            for i in range(count):
                child = None
                try:
                    child = node.get_child_at_index(i)
                except Exception:
                    pass
                if child is not None:
                    hit = walk(child, point, depth + 1)
                    if hit is not None:
                        best = hit
                        break
            if best is None:
                best = node
            return best
    except Exception:
        pass
    return None

def describe(node):
    out = {}
    try:
        out["role"] = node.get_role_name() or ""
    except Exception:
        out["role"] = ""
    try:
        name = node.get_name()
        if name:
            out["name"] = name[:240]
    except Exception:
        pass
    try:
        desc = node.get_description()
        if desc:
            out["description"] = desc[:480]
    except Exception:
        pass
    try:
        ext = node.get_extents(Atspi.CoordType.SCREEN)
        if ext is not None and ext.width >= 0 and ext.height >= 0:
            out["box"] = {"x": ext.x, "y": ext.y, "width": ext.width, "height": ext.height}
    except Exception:
        pass
    return out

try:
    Atspi.init()
    desktop = Atspi.get_desktop(0)
    apps = desktop.get_child_count() if desktop is not None else 0
    hit = None
    hit_app = None
    for i in range(min(apps, 100)):
        app = desktop.get_child_at_index(i)
        if app is None:
            continue
        for j in range(min(app.get_child_count(), 40)):
            win = app.get_child_at_index(j)
            if win is None:
                continue
            found = walk(win, (x, y), 0)
            if found is not None and (hit is None or True):
                hit = found
                hit_app = app
                break
        if hit is not None:
            break
    if hit is None:
        print(json.dumps({"kind": "empty"}))
        sys.exit(0)
    chain = []
    node = hit
    guard = 0
    while node is not None and guard < 32:
        chain.append(describe(node))
        guard += 1
        try:
            parent = node.get_parent()
        except Exception:
            parent = None
        if parent is None or parent is node:
            break
        node = parent
    result = {"kind": "hit", "hit": {"tree": chain[:32]}}
    try:
        if hit_app is not None:
            name = hit_app.get_name()
            if name:
                result["hit"]["application"] = name[:240]
    except Exception:
        pass
    for entry in chain:
        if entry.get("role") in ("frame", "window", "dialog") and entry.get("name"):
            result["hit"]["windowTitle"] = entry["name"]
            break
    print(json.dumps(result))
except Exception as e:
    print(json.dumps({"kind": "unavailable", "why": str(e)[:200]}))
`;

/** Reads of the tree share one process; each pick is one run, never a daemon. */
const QUERY_TIMEOUT_MS = 5_000;

export function hitTestOsTree(point: { x: number; y: number }): Promise<OsTreeAnswer> {
  return new Promise((resolve) => {
    execFile(
      "python3",
      ["-c", QUERY_SCRIPT, String(Math.round(point.x)), String(Math.round(point.y))],
      {
        timeout: QUERY_TIMEOUT_MS,
        maxBuffer: 1024 * 1024,
        env: hostEnv(),
      },
      (error, stdout) => {
        if (error) {
          resolve({
            kind: "unavailable",
            // i18n-exempt: a diagnostic the log reads, never shown
            why: "python3 did not answer the accessibility tree",
          });
          return;
        }
        try {
          const raw = JSON.parse(stdout.trim().split("\n").pop() ?? "") as {
            kind: string;
            why?: string;
            hit?: OsTreeHit;
          };
          if (raw.kind === "hit" && raw.hit?.tree?.length) {
            resolve({ kind: "hit", hit: raw.hit });
          } else if (raw.kind === "empty") {
            resolve({ kind: "empty" });
          } else {
            // i18n-exempt: a diagnostic the log reads, never shown
            resolve({ kind: "unavailable", why: raw.why ?? "the tree read failed" });
          }
        } catch {
          // i18n-exempt: a diagnostic the log reads, never shown
          resolve({ kind: "unavailable", why: "the tree read answered nothing readable" });
        }
      },
    );
  });
}

export const __testables = { area };
