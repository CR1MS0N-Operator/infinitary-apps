import { expect, test } from "@playwright/test";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import { NOTE_COMMENT_LABEL } from "../../src/shared/cardNotes";
import * as m from "../../src/shared/i18n/messages.generated";
import { scratchDir } from "../helpers/scratchDirs";
import { cardBody } from "./frames";
import { launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { showCard, shownEntry } from "./stack";
import { focusOn, frameHoldsWindowFocus, pressWindowKey } from "./windowKeys";

/**
 * Card cursor (Vim-style normal mode, INF-9440 part card-cursor):
 * under Vim keys, a move key shows the cursor while focus stays on the card;
 * v and e select words and Enter annotates them; } steps through questions
 * where Space and Enter answer them and advance to the card's default button.
 */

const TITLE = "Schedule the nightly export";
const SELECTED_WORD = "nightly";
const COMMENT = "Keep this cadence";

test("card cursor moves, selects and annotates words, then answers two questions by keys", async () => {
  test.setTimeout(120_000);
  const userDataDir = scratchDir("infinitary-card-cursor-");
  const db = openDatabase(userDataDir);
  try {
    new CardStore(db).upsert({
      id: "card-cursor-journey",
      author: "firstmate",
      meta: "firstmate",
      title: TITLE,
      body:
        `<p>The nightly export now writes one file per project.</p>` +
        `<fieldset><legend>How often should the export run?</legend>` +
        `<label><input type="radio" name="cadence" value="night" required> Every night</label>` +
        `<label><input type="radio" name="cadence" value="week" required data-inf-recommended> Every week</label>` +
        `<label><input type="radio" name="cadence" value="other" data-inf-write-in> Something else</label>` +
        `</fieldset>` +
        `<fieldset><legend>What should each file list?</legend>` +
        `<label><input type="checkbox" name="fields" value="titles"> Task titles</label>` +
        `<label><input type="checkbox" name="fields" value="closed"> When each task closed</label>` +
        `</fieldset>`,
      actions: [
        { id: "later", label: "Not now", variant: "secondary" },
        { id: "approve", label: "Approve", variant: "primary", default: true },
      ],
      priority: 30,
      status: "ready",
      createdAt: Date.now(),
    });
  } finally {
    db.close();
  }

  const launched = await launchApp({ userDataDir, withMockProvider: true, keys: "vim" });
  try {
    const { app, page } = launched;
    await resizeWindow(app, page, { width: 1280, height: 820 });
    await showCard(page, TITLE);
    const frame = cardBody(page, TITLE);

    await test.step("move key, v, e and Enter annotate the selected word", async () => {
      await focusOn(shownEntry(page));
      await pressWindowKey(app, "w");
      await expect(frame.locator("[data-inf-cursor]")).toBeVisible();
      await expect(page.locator('[data-visual-keys="cursor"]')).toBeVisible();
      await pressWindowKey(app, "v");
      await expect(frame.locator("[data-inf-visual-caret]")).toBeVisible();
      await frameHoldsWindowFocus(frame.locator("body"));
      await page.keyboard.press("e");
      await page.keyboard.press("Enter");
      const comment = page.getByRole("textbox", { name: NOTE_COMMENT_LABEL });
      await expect(comment).toBeFocused();
      await comment.fill(COMMENT);
      await page.keyboard.press("Enter");
      // Queued annotation in the thread names both the comment and the selected word (never satisfied by the comment or card title).
      const thread = shownEntry(page).locator("[data-card-thread]");
      await expect(thread).toContainText(COMMENT);
      await expect(thread).toContainText(SELECTED_WORD);
      // After Queue, cursor returns to the end of those words on the card.
      await expect(frame.locator("[data-inf-cursor]")).toBeVisible();
    });

    await test.step("answer two questions with }, Space and Enter", async () => {
      await focusOn(shownEntry(page));
      await pressWindowKey(app, "}", ["shift"]);
      await expect(frame.locator("[data-inf-cursor]")).toBeVisible();
      await expect(page.locator('[data-visual-keys="cursor"]')).toContainText(
        m.shellCursorPickNext(),
      );
      await page.keyboard.press("Space");
      await expect(frame.getByRole("radio", { name: "Every week" })).toBeChecked();
      await page.keyboard.press("Enter");
      await page.keyboard.press("Space");
      await expect(frame.getByRole("checkbox", { name: "Task titles" })).toBeChecked();
      await page.keyboard.press("Enter");
      await expect(shownEntry(page).getByRole("button", { name: /Approve/ })).toBeFocused();
    });
  } finally {
    await launched.close();
  }
});
