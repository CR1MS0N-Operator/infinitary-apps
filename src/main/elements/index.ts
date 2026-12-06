import type { ElementCapture } from "@shared/elementPicking";
import { BrowserWindow } from "electron";
import { broadcast } from "../ipc";
import { ElementPicker } from "./picker";

/**
 * The door into element picking (docs/element-picking.md): the window
 * command `elements.point` starts a session, and a finished capture is
 * pushed to every window, whose composer chips it. The push carries the
 * capture whole, with its picture inline - it is the captain's own pick,
 * already on its way to their own composer, nothing an agent reads.
 */

export type ElementPickingHost = {
  picker: ElementPicker;
  /** The command's handler: start a session, or no-op while one runs. */
  point: () => void;
};

export function startElementPicking(linux: boolean): ElementPickingHost {
  const ownWindows = (): BrowserWindow[] =>
    BrowserWindow.getAllWindows().filter((win) => !picker.overlayIds().has(win.id));
  const picker: ElementPicker = new ElementPicker({
    linux,
    ownWindows,
    deliver: (capture: ElementCapture, png?: Buffer) => {
      broadcast("inf:elements:captured", {
        capture,
        pngBase64: png ? png.toString("base64") : undefined,
      });
    },
  });
  const host: ElementPickingHost = {
    picker,
    point: () => {
      void picker.start();
    },
  };
  current = host;
  return host;
}

// The one host the app starts: every window's `elements.point` handler calls
// through it, so the command's wiring in app.ts threads no parameter. A
// window created before startup finishes never fires it: the command's key
// reaches the handler only after the page's first input.
let current: ElementPickingHost | undefined;

/** The running host's `point`, or no work before startup finishes. */
export function elementsPoint(): void {
  current?.point();
}

/**
 * The command's window handler as one record, so a window's command set
 * merges it in a word and the line that names every other handler keeps its
 * length (docs/element-picking.md).
 */
export const elementCommands: Readonly<Record<"elements.point", () => void>> = {
  "elements.point": elementsPoint,
};
