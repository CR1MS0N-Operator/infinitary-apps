import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { ANNOTATION_RANGE } from "../fixtures/cardAnnotations";
import {
  caretDrawn,
  command,
  findWords,
  selected,
  strip,
  toBodyMatch,
  vimWindow,
} from "./cardVisual";
import { inShown } from "./stack";

/** Picking words in a card by keys (`./cardVisual`): one window per file. */
test("v starts on the current find match whole, w b e 0 $ o move its moving end, and each key counts as a press", async () => {
  const { bridge, frame } = await vimWindow();
  await findWords(ANNOTATION_RANGE);
  await toBodyMatch();
  frame.focus();
  command(bridge, "cards.select-words");
  await expect.poll(selected).toBe(ANNOTATION_RANGE);
  await expect.poll(caretDrawn).toBe(true);
  await expect.poll(strip).not.toBeNull();

  // A key the mode takes still counts as a press the captain began (app/presses.ts), so a card
  // they pointed at cannot take focus in the middle of it.
  const { pressesSoFar } = await import("../../src/renderer/src/app/presses");
  const before = pressesSoFar();
  // o swaps the ends: the moving end is now on "plain", and w takes it to "failed".
  await userEvent.keyboard("o");
  await expect.poll(pressesSoFar).toBe(before + 1);
  await userEvent.keyboard("w");
  await expect.poll(selected).toBe("failed check");
  // b takes it back to "plain"; e to the end of "plain", inside the selection.
  await userEvent.keyboard("b");
  await expect.poll(selected).toBe(ANNOTATION_RANGE);
  await userEvent.keyboard("e");
  await expect.poll(selected).toBe("n failed check");
  // 0 and $ reach the line's ends from the fixed end on "check".
  await userEvent.keyboard("0");
  await expect.poll(selected).toBe("A change the queue sent back showed as a plain failed check");
  await userEvent.keyboard("$");
  await expect.poll(selected).toBe("k.");

  // INF-9440 (leave-visual=cursor): first Esc leaves visual to the cursor, second hides the cursor, third closes find.
  await userEvent.keyboard("{Escape}");
  await expect.poll(selected).toBe("");
  await expect.poll(caretDrawn).toBe(false);
  await expect.poll(() => strip()?.getAttribute("data-visual-keys")).toBe("cursor");
  await userEvent.keyboard("{Escape}");
  await expect.poll(strip).toBeNull();
  expect(inShown("[data-card-find-count]")).not.toBeNull();
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => document.querySelector("[data-card-find-count]")).toBeNull();
});
