import { expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { useShellStore } from "../../src/renderer/src/app/store";
import { voiceController } from "../../src/renderer/src/voice/voiceController";
import { box, boxLocator, draft, HALF_TYPED, openOverlay, TITLES } from "./overlayMessage";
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
 * Escape while recording drops the recording with the overlay still up and the typed words kept. Capture and transcription stand in, as `store.voice.test.ts` does. One window per file, as this layer draws.
 */

test("Escape while the box records drops the recording and keeps the overlay and the typed words", async () => {
  vi.spyOn(voiceController, "start").mockResolvedValue(undefined);
  vi.spyOn(voiceController, "finish").mockImplementation(async () => null);
  vi.spyOn(voiceController, "abandon").mockImplementation(() => {});
  const bridge = await openOverlay(TITLES, draft(HALF_TYPED));
  bridge.answer("inf:voice:mic-access", { access: "granted" });
  await expect.element(page.getByRole("region", { name: TITLES[0], exact: true })).toBeVisible();
  await stageAtRest();
  await userEvent.click(boxLocator());
  useShellStore.setState({
    dictation: { enabled: true, key: "AltRight" },
    voiceSupported: true,
    voiceModelReady: true,
  });

  dictationKeyDown();
  const shell = document.querySelector<HTMLElement>("[data-voice-input-shell]");
  if (!shell) throw new Error("The overlay drew no message box shell");
  await expect.poll(() => shell.dataset.voiceInputMode).toBe("recording");

  // Escape lands while the hold is still down.
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  dictationKeyUp();

  // The recording is dropped, the box keeps its typed words, and the overlay stays up.
  await expect.poll(() => shell.dataset.voiceInputMode).toBe("idle");
  expect(voiceController.abandon).toHaveBeenCalled();
  expect(voiceController.finish).not.toHaveBeenCalled();
  expect(box()?.value).toBe(HALF_TYPED);
  expect(bridge.requests("inf:overlay:hide")).toEqual([]);
  await expect.element(page.getByRole("region", { name: TITLES[0], exact: true })).toBeVisible();
  vi.restoreAllMocks();
});
