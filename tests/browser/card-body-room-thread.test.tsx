import { expect, test } from "vitest";
import { page } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { ACTIONS, BODY, FILES, frames, part, shown, TASK_TITLE, TITLE } from "./cardBodyRoom";
import { seededHome, subscribed } from "./freshHome";
import { answerStack, bodyDrawn, SHOWN_ENTRY, stageAtRest } from "./stack";
import { openWindow } from "./window";

/**
 * Issue #627's card with a thread under it, which opens beside the card: its
 * choices stand under the thread's field, so the count and Decline stay with
 * them and never move beside the card's own field (INF-9659's plan, part 4,
 * "on a card with its field and no open thread slot").
 */
test("under an open thread's field the count and Decline stay with the choices, never beside the field", async () => {
  const home = subscribed(
    await seededHome({
      title: TITLE,
      taskTitle: TASK_TITLE,
      body: BODY,
      files: FILES,
      actions: ACTIONS,
      thread: ["Which of these can wait?", "#597 can wait; replying already works."],
    }),
  );
  const bridge = fakeBridge(home);
  answerStack(bridge, home);
  bridge.answer("inf:cards:saved-files", { files: [], batch: null });
  await page.viewport(1280, 800);
  await openWindow(bridge);
  await expect.element(page.getByRole("region", { name: TITLE, exact: true })).toBeVisible();
  await bodyDrawn(TITLE);
  await expect.poll(() => shown("[data-thread-collapse]")).not.toBeNull();
  await stageAtRest();
  await frames(10);

  const decline = document.querySelector<HTMLElement>(`${SHOWN_ENTRY} button[data-card-declines]`);
  expect(decline).not.toBeNull();
  expect(document.querySelector(`${SHOWN_ENTRY} [data-card-lifted]`)).toBeNull();
  expect(part("[data-card-comment-row]")?.querySelector("[data-card-declines]") ?? null).toBeNull();
  expect([...new Set(bridge.unanswered)]).toEqual([]);
});
