import { expect, test } from "vitest";
import { controllerOf } from "../../src/renderer/src/plugins/frames/frameFocus";
import { ANNOTATION_RANGE } from "../fixtures/cardAnnotations";
import { command, findWords, selected, toBodyMatch, vimWindow } from "./cardVisual";

/** Picking words in a card by keys (`./cardVisual`): one window per file. */
test("v starts on the current find match whole while the window reads the find again", async () => {
  const { bridge, frame } = await vimWindow();
  await findWords(ANNOTATION_RANGE);
  await toBodyMatch();
  // The window reads the find again when the card draws again or the host updates it, as Queue
  // does by adding the note's row; until its mark comes back, the match it read before still holds
  // (INF-9001's plan, "Where v starts": the current find match, selected whole).
  const controller = controllerOf(frame);
  if (!controller) throw new Error("missing card body controller");
  expect((await controller.findRead())?.text).toContain(ANNOTATION_RANGE);
  frame.focus();
  command(bridge, "cards.select-words");
  await expect.poll(selected).toBe(ANNOTATION_RANGE);
});
