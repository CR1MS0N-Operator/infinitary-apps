import { expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { useShellStore } from "../../src/renderer/src/app/store";
import { voiceController } from "../../src/renderer/src/voice/voiceController";
import { boxLocator, draft, openOverlay, TITLES } from "./overlayMessage";
import { stageAtRest } from "./stack";

/** The dictation key as the window hears it (docs/composer.md, "Voice"):
 * this layer's keyboard cannot make a right-side key (probe: every Alt
 * reads AltLeft), so the press is the same key event the key makes. */
function dictationKeyDown(): void {
  window.dispatchEvent(new KeyboardEvent("keydown", { code: "AltRight" }));
}
function dictationKeyUp(): void {
  window.dispatchEvent(new KeyboardEvent("keyup", { code: "AltRight" }));
}

/**
 * Talking into the card overlay's message box (docs/card-overlay.md,
 * "Talking into the box"). SCR-334's approved moonshot lane, piece 4:
 * voice-first operation - the dictation key works in the overlay as in the
 * window, over whatever app is in front.
 * With the voice model not yet here, a press asks under the box instead of recording: the first-use consent. One window per file, as this layer draws.
 */

test("before the model is here, a press asks under the box instead of recording", async () => {
  vi.spyOn(voiceController, "start").mockResolvedValue(undefined);
  const bridge = await openOverlay(TITLES, draft(""));
  bridge.answer("inf:voice:mic-access", { access: "granted" });
  await expect.element(page.getByRole("region", { name: TITLES[0], exact: true })).toBeVisible();
  await stageAtRest();
  await userEvent.click(boxLocator());
  // The home's voice stand-in has no model, as a first use finds it.
  useShellStore.setState({
    dictation: { enabled: true, key: "AltRight" },
    voiceSupported: true,
    voiceModelReady: false,
  });

  dictationKeyDown();
  dictationKeyUp();
  // The first-use consent shows under the box and nothing records.
  await expect
    .poll(() => document.querySelector("[data-voice-notice]")?.getAttribute("data-voice-notice"))
    .toBe("consent");
  expect(voiceController.start).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});
