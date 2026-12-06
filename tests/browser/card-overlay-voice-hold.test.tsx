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

/** Held past the tap-or-hold line, so a release accepts as a hold. */
const PAST_THE_HOLD_MS = 350;

/**
 * Talking into the card overlay's message box (docs/card-overlay.md,
 * "Talking into the box"). SCR-334's approved moonshot lane, piece 4:
 * voice-first operation - the dictation key works in the overlay as in the
 * window, over whatever app is in front.
 * A hold records into the box, its words land at the caret with the box focused, and Enter sends them as typed words do.
 * Capture and transcription stand in where the key's effect is what is under test, as `store.voice.test.ts` does; the capture path itself runs in the desktop lane's voice journeys. One window per file, as this layer draws.
 */

const TRANSCRIPT = "the midnight backup";

test("a hold of the dictation key records into the box, and its words land at the caret", async () => {
  vi.spyOn(voiceController, "start").mockResolvedValue(undefined);
  const finish = vi.spyOn(voiceController, "finish").mockImplementation(async () => TRANSCRIPT);
  vi.spyOn(voiceController, "abandon").mockImplementation(() => {});
  const bridge = await openOverlay(TITLES, draft(HALF_TYPED));
  bridge.answer("inf:voice:mic-access", { access: "granted" });
  await expect.element(page.getByRole("region", { name: TITLES[0], exact: true })).toBeVisible();
  await stageAtRest();
  await expect.poll(() => box()?.value).toBe(HALF_TYPED);
  await userEvent.click(boxLocator());

  // Section: the dictation key works in the panel once its voice reads settle.
  useShellStore.setState({
    dictation: { enabled: true, key: "AltRight" },
    voiceSupported: true,
    voiceModelReady: true,
  });

  // Section: a hold records into the box, which shows the recording pill read-only.
  dictationKeyDown();
  const shell = document.querySelector<HTMLElement>("[data-voice-input-shell]");
  if (!shell) throw new Error("The overlay drew no message box shell");
  await expect.poll(() => shell.dataset.voiceInputMode).toBe("recording");
  expect(finish).not.toHaveBeenCalled();
  await new Promise((done) => setTimeout(done, PAST_THE_HOLD_MS));
  dictationKeyUp();

  // Section: the released hold's words land at the caret with the box focused.
  const typed = `${HALF_TYPED} ${TRANSCRIPT} `;
  await expect.poll(() => box()?.value).toBe(typed);
  expect(box()?.selectionStart).toBe(typed.length);
  await expect.element(boxLocator()).toHaveFocus();

  // Section: Enter sends the spoken words as typed ones do.
  await userEvent.keyboard("{Enter}");
  await expect
    .poll(() => bridge.requests("inf:converse").map(([turn]) => turn))
    .toEqual([expect.objectContaining({ text: typed.trimEnd(), visibleCardId: "stays-1" })]);
  expect([...new Set(bridge.unanswered)]).toEqual([]);
  vi.restoreAllMocks();
});
