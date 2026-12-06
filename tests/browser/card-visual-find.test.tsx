import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { caretDrawn, command, findWords, selected, strip, vimWindow } from "./cardVisual";

/** Picking words in a card by keys (`./cardVisual`): one window per file. */
test("v starts on the first words in view, even after an earlier mode left words selected, and n moves the moving end to the next match", async () => {
  const { bridge, frame } = await vimWindow();
  frame.focus();
  command(bridge, "cards.select-words");
  // One character at the start, as in Vim.
  await expect.poll(selected).toBe("A");
  // "A" is a word of its own already at its end, so e reaches the next word's end, as in Vim.
  await userEvent.keyboard("e");
  await expect.poll(selected).toBe("A change");

  // Find with the mode on: the field takes focus, which ends the mode and keeps the words.
  await findWords("check");
  await expect.poll(strip).toBeNull();
  expect(await selected()).toBe("A change");
  // Words the mode left are not the pointer's, and the current match is the title's, outside
  // the body, so v starts again on the first words in view (INF-9001's plan, "Where v starts").
  frame.focus();
  command(bridge, "cards.select-words");
  await expect.poll(strip).not.toBeNull();
  await expect.poll(caretDrawn).toBe(true);
  await expect.poll(selected).toBe("A");
  // n steps to the body's first match, and the moving end jumps to its end.
  command(bridge, "cards.find-next");
  await expect.poll(selected).toBe("A change the queue sent back showed as a plain failed check");
});
