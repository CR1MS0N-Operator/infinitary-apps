import { appendFileSync } from "node:fs";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { scratchDir } from "../helpers/scratchDirs";
import { frameElement } from "./frames";
import { launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { expandDock, openGroup, pressRow, RECORD_FRAME_SELECTOR, recordCard } from "./rails";
import { shownEntry, stageAtRest } from "./stack";

/**
 * Source: a reported 2 to 3 s wait opening task records,
 * measured as the stage's 4 s hold on a record whose facts push its body
 * frame below the card's scroller (INF-8653). Chromium gives a frame out of
 * sight no drawing frames, so a record that waited for that frame appeared
 * only when the hold ended. A goal of about 1,500 characters does that at
 * 1280 x 800, the size the measurement found it at.
 */
const SIZE = { width: 1280, height: 800 };
const goal = (what: string) =>
  Array.from(
    { length: 24 },
    (_, i) => `Step ${i + 1}: read the ${what} soundings against the last survey.`,
  ).join(" ");

/** The shown record's body frame and the scroller it sits in. */
const bodyFrame = (page: Page): Locator => frameElement(page, RECORD_FRAME_SELECTOR);
const scroller = (page: Page): Locator => recordCard(page).locator("[data-card-body]");

/**
 * Opens a record through `open` and requires the stage to have shown it
 * because it was ready, not because its hold ran out: the app's own timing
 * marks put `stage:drawn` before `stage:visible` (docs/renderer.md, "Timing
 * marks"); a hold that expires leaves no `stage:drawn`. The order, not a
 * millisecond budget, is the assertion. The body frame starts out of sight
 * and undrawn, which is what this journey is about. How long each open took
 * is kept beside the run's report as evidence, never asserted.
 */
async function opensReady(page: Page, taskId: string, open: () => Promise<void>): Promise<void> {
  const pressed = await page.evaluate(() => {
    for (const mark of performance.getEntriesByType("mark"))
      if (mark.name.startsWith("stage:")) performance.clearMarks(mark.name);
    return performance.now();
  });
  await open();
  await expect(recordCard(page)).toHaveAttribute("data-task-record", taskId);
  await page.waitForFunction(() => performance.getEntriesByName("stage:visible").length > 0);
  const timeline = await page.evaluate(() =>
    performance
      .getEntriesByType("mark")
      .filter((mark) => mark.name.startsWith("stage:"))
      .map((mark) => ({ name: mark.name, at: mark.startTime })),
  );
  appendFileSync(
    test.info().outputPath("opens.jsonl"),
    `${JSON.stringify({ taskId, marks: timeline.map((m) => [m.name, Math.round(m.at - pressed)]) })}\n`,
  );
  const marks = timeline.map((mark) => mark.name);
  const drawn = marks.indexOf("stage:drawn");
  expect(drawn, "the record is ready, not shown by its hold's end").toBeGreaterThanOrEqual(0);
  expect(drawn, "the record is ready before it is shown").toBeLessThan(
    marks.indexOf("stage:visible"),
  );
  await expect(shownEntry(page)).toHaveCSS("opacity", "1");
  expect(
    await bodyFrame(page).evaluate(
      (frame, body) => {
        const below = frame.getBoundingClientRect().top >= body.getBoundingClientRect().bottom;
        return { below, drawn: frame.hasAttribute("data-frame-drawn") };
      },
      await scroller(page).elementHandle(),
    ),
    "the body frame starts below the card's visible edge, undrawn",
  ).toEqual({ below: true, drawn: false });
  await stageAtRest(page);
}

test("a tall task record shows once its facts are drawn, with its body out of sight", async () => {
  test.setTimeout(120_000);
  const userDataDir = scratchDir("infinitary-record-tall-");
  const db = openDatabase(userDataDir);
  const tasks = new TaskService({ db, strict: true });
  const a = seedTask(tasks, {
    id: "tall-a",
    title: "Survey the harbour",
    status: "queued",
    startPolicy: "on-request",
    goal: goal("harbour"),
  });
  const b = seedTask(tasks, {
    id: "tall-b",
    title: "Survey the river",
    status: "queued",
    startPolicy: "on-request",
    goal: goal("river"),
  });
  db.close();
  const app = await launchApp({ userDataDir, withMockProvider: true });
  try {
    const { page } = app;
    await resizeWindow(app.app, page, SIZE);
    await expandDock(page, "now");
    await openGroup(page, "backlog");

    await test.step("a cold open on an empty stage", () =>
      opensReady(page, a.id, () => pressRow(page, a.key)));
    await test.step("a record replacing another from Tasks", () =>
      opensReady(page, b.id, () => pressRow(page, b.key)));
    await test.step("paging back to the first record", async () => {
      const toA = (await page.getByRole("button", { name: "Next card" }).isEnabled())
        ? "Next card"
        : "Previous card";
      await opensReady(page, a.id, () => page.getByRole("button", { name: toA }).click());
    });

    await test.step("scrolling the body into view moves nothing already read", async () => {
      const box = await scroller(page).boundingBox();
      if (!box) throw new Error("no record body box");
      const ended = await scroller(page).evaluateHandle((el) => ({
        top: new Promise<number>((resolve) =>
          el.addEventListener("scrollend", () => resolve(el.scrollTop), { once: true }),
        ),
      }));
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.wheel(0, 4_000);
      await page.evaluate((scrolled) => scrolled.top, ended);
      const place = () =>
        recordCard(page).evaluate((card) => {
          const body = card.querySelector<HTMLElement>("[data-card-body]");
          const goalLine = card.querySelector("[data-record-goal]");
          return {
            scrollTop: body?.scrollTop ?? -1,
            cardHeight: Math.round(card.getBoundingClientRect().height),
            goalTop: Math.round(goalLine?.getBoundingClientRect().top ?? 0),
          };
        });
      const before = await place();
      expect(before.scrollTop).toBeGreaterThan(0);
      await expect(bodyFrame(page)).toHaveAttribute("data-frame-drawn", "");
      await stageAtRest(page);
      expect(await place()).toEqual(before);
    });

    // The first record keeps the place it was scrolled to; the second was
    // left at its top, so its body starts out of sight again.
    await test.step("reopening the other record from Tasks", () =>
      opensReady(page, b.id, () => pressRow(page, b.key)));
  } finally {
    await app.close();
  }
});
