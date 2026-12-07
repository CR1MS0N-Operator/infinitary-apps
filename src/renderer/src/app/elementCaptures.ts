import { captureWords, type ElementCapture, elementCaptureBlock } from "@shared/elementPicking";
import * as m from "@shared/i18n/messages.generated";
import type { ShellGet, ShellSet } from "./store";

/**
 * A capture the desktop picker finished, into the composer as the chips the
 * captain reviews (docs/element-picking.md): the structured block as a
 * paste chip, so the exact words the agent will read sit in the draft where
 * the captain can read or remove them, and the frozen-frame crop as a
 * picture attachment beside it. Nothing reaches an agent before the send:
 * a chip is a draft, and removing either keeps the other a draft too.
 */

/** The paste chip's display name and the picture's, paired so the captain sees they belong together. */
function captureName(capture: ElementCapture, count: number): string {
  // i18n-exempt: the fallback name only shows when the catalog is empty, which the translations never are
  return (
    m.elementPickedChip({ what: captureWords(capture) }).slice(0, 120) || `pointed element ${count}`
  );
}

export function followElementCaptures(get: ShellGet, set: ShellSet): void {
  window.infinitary.elements.onCaptured(({ capture, pngBase64 }) => {
    const state = get();
    // The block names the picture by its place among the message's pictures:
    // the one this capture adds comes after the attachments already there,
    // read back after the cap or the size limit either took it or refused it.
    const before = state.attachments.length;
    if (pngBase64) {
      state.attachImages([
        {
          id: `element-${capture.id}`,
          preview: `data:image/png;base64,${pngBase64}`,
          mimeType: "image/png",
          data: pngBase64,
          name: `pointed-element-${capture.id}.png`,
        },
      ]);
    }
    const landed = pngBase64 ? get().attachments.length > before : false;
    const pictureNumber = landed ? before + 1 : null;
    const text = elementCaptureBlock(capture, pictureNumber);
    state.attachPastedText(text, captureName(capture, pictureNumber ?? before + 1));
    // The box takes focus with the caret at its end, so the captain writes
    // what should happen to the thing they pointed at right away.
    set((s) => ({
      focusRequest: s.focusRequest + 1,
      focusCaret: { request: s.focusRequest + 1, at: s.inputText.length },
    }));
  });
}
