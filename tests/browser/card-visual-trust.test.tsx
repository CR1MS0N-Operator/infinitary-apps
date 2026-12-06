import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { ANNOTATION_TITLE } from "../fixtures/cardAnnotations";
import { caretDrawn, command, selected, vimWindow } from "./cardVisual";
import { inCardBody } from "./stack";

/** Picking words in a card by keys (`./cardVisual`): one window per file. */
test("a card's own script can neither move nor copy the words, nor start the mode", async () => {
  const { bridge, frame } = await vimWindow();
  // A card's script hears the window's messages to its body, and with them the body's document id.
  await inCardBody(ANNOTATION_TITLE, () => {
    const seen = window as unknown as { heard?: { fm: unknown; document: unknown } };
    window.addEventListener("message", (event) => {
      if (!seen.heard && event.data?.type === "visual")
        seen.heard = { fm: event.data.fm, document: event.data.document };
    });
  });
  frame.focus();
  command(bridge, "cards.select-words");
  await expect.poll(caretDrawn).toBe(true);
  await userEvent.keyboard("{Escape}");
  await expect.poll(caretDrawn).toBe(false);

  // It posts the window's start message, word for word, to itself; a message it posts after
  // arrives after it, so the bridge has heard the first by the time the second is in.
  const forged = await inCardBody(ANNOTATION_TITLE, async () => {
    const heard = (window as unknown as { heard: { fm: unknown; document: unknown } }).heard;
    window.postMessage({ ...heard, type: "visual", on: true, vim: true, top: 0, page: 400 }, "*");
    await new Promise<void>((done) => {
      window.addEventListener("message", (event) => event.data === "after" && done());
      window.postMessage("after", "*");
    });
    return document.querySelector("[data-inf-visual-caret]") !== null;
  });
  expect(forged).toBe(false);

  command(bridge, "cards.select-words");
  await expect.poll(selected).toBe("A");
  // Script-made presses are not trusted: nothing moves and nothing is copied.
  await inCardBody(ANNOTATION_TITLE, () => {
    for (const key of ["e", "w", "y"])
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  });
  expect(await selected()).toBe("A");
  expect(await caretDrawn()).toBe(true);
  await userEvent.keyboard("{Escape}");
  await expect.poll(caretDrawn).toBe(false);
});
