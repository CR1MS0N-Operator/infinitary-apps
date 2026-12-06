import { NOTE_COMMENT_LABEL } from "@shared/cardNotes";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { ANNOTATION_RANGE, ANNOTATION_TITLE } from "../fixtures/cardAnnotations";
import {
  caretDrawn,
  command,
  cursorChar,
  cursorDrawn,
  findWords,
  selected,
  strip,
  toBodyMatch,
  vimWindow,
} from "./cardVisual";

/** Picking words in a card by keys (`./cardVisual`): one window per file. */
test("Enter opens the note popover on the words, Queue lands on the cursor at their end, and y copies", async () => {
  const { bridge, frame } = await vimWindow();
  const { useShellStore } = await import("../../src/renderer/src/app/store");
  const entry = document.querySelector<HTMLElement>('[data-stage-entry="shown"]');
  const card = useShellStore.getState().cards.find((card) => card.title === ANNOTATION_TITLE);
  if (!card || !entry) throw new Error("missing saved annotation example");
  await findWords(ANNOTATION_RANGE);
  await toBodyMatch();
  frame.focus();
  command(bridge, "cards.select-words");
  await expect.poll(selected).toBe(ANNOTATION_RANGE);
  // The Copy and Annotate offer follows the selection.
  await expect
    .poll(() => useShellStore.getState().annotationOffer?.note.excerpt)
    .toBe(ANNOTATION_RANGE);

  await userEvent.keyboard("{Enter}");
  const comment = page.getByRole("textbox", { name: NOTE_COMMENT_LABEL });
  await expect.poll(() => document.activeElement === comment.element()).toBe(true);
  expect(useShellStore.getState().annotationPick).toMatchObject({
    keys: true,
    note: { excerpt: ANNOTATION_RANGE },
  });
  await expect.poll(strip).toBeNull();
  await userEvent.keyboard("Name the batch{Enter}");
  await expect.poll(() => useShellStore.getState().replyNotes[card.id]?.length).toBe(1);
  // The captain's after-queue answer: back to the words with the cursor at their end ("k"), so v goes on at once.
  await expect.poll(() => document.activeElement === entry).toBe(true);
  await expect.poll(() => cursorDrawn()).toBe(true);
  await expect.poll(() => cursorChar()).toBe("k");

  // v starts selecting from the cursor at "k"; b extends backward over "check", y copies and lands back on cursor.
  command(bridge, "cards.select-words");
  await expect.poll(caretDrawn).toBe(true);
  await expect.poll(selected).toBe("k");
  await userEvent.keyboard("b");
  await expect.poll(selected).toBe("check");
  await userEvent.keyboard("y");
  // INF-9440 (leave-visual=cursor): y copies and lands back on the cursor at the selection's start.
  await expect.poll(() => strip()?.getAttribute("data-visual-keys")).toBe("cursor");
  await expect.poll(selected).toBe("");
  // Headless Chromium's private clipboard, never the person's.
  const reply = document.querySelector<HTMLTextAreaElement>("[data-card-reply] textarea");
  if (!reply) throw new Error("missing reply field");
  reply.focus();
  const modifier = navigator.platform.includes("Mac") ? "Meta" : "Control";
  await userEvent.keyboard(`{${modifier}>}v{/${modifier}}`);
  await expect.poll(() => reply.value).toBe("check");
});
