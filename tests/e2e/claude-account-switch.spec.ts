import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { reportSummary } from "@shared/feed";
import { TaskStore } from "../../src/core/storage/taskRecords";
import * as m from "../../src/shared/i18n/messages.generated";
import { CLAUDE_CREW_ACCOUNT, launchClaudeCrew, type OtherClaude } from "./claudeCrew";
import type { LaunchedApp } from "./launch";
import { claudeAccountFolder } from "./mockClaudeClient";
import { CLAUDE_CREWMATE_MARKER, SPAWN_PROMPT_MARKER, STEER_PROMPT_MARKER } from "./mockProvider";
import { reportLine, taskKey } from "./rails";
import { readSavedData } from "./savedData";
import {
  CLAUDE_SWITCH_FIRST_REPORT,
  CLAUDE_SWITCH_MARKER,
  CLAUDE_SWITCH_MOVED_REPORT,
  CLAUDE_SWITCH_STEER,
  claudeSwitch,
} from "./scenarios/claudeSwitch";

/**
 * Work on a Claude account whose allowance runs out moves by itself to
 * another Claude account of the same kind, with no card (docs/claude-client.md,
 * "Moving work between Claude accounts"). A crewmate on the first account
 * reports, then the captain's next word for it meets a spent plan; once its
 * turn ends the task reopens the same conversation on the other account.
 * Each account runs in its own folder, so the conversation's transcript is
 * carried into the other account's folder before it resumes, and the word
 * that met the spent plan goes to the other account at once, not at the
 * first one's reset.
 */

const OTHER: OtherClaude = { id: "acct_claude_second", label: "Personal B", percentRemaining: 90 };
const TITLE = `${CLAUDE_SWITCH_MARKER} ${CLAUDE_CREWMATE_MARKER}`;

let launched: LaunchedApp | undefined;

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
});

/** Every transcript the account's own folder holds. */
function transcripts(folder: string): string[] {
  const projects = join(folder, "projects");
  if (!existsSync(projects)) return [];
  return readdirSync(projects, { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(".jsonl"))
    .map((name) => readFileSync(join(projects, name), "utf8"));
}

test("work on a spent Claude account moves by itself with its conversation to the other account", async () => {
  const spent = { on: false, resetsAt: Date.now() + 2 * 3600 * 1000 };
  launched = await launchClaudeCrew({
    scenarios: [claudeSwitch(spent)],
    // A subscription login reads the plan's headers; the client meets the
    // spent plan once rather than retrying it.
    claudeTurns: { credential: "subscription", maxRetries: 0 },
    otherClaude: OTHER,
  });
  const { page, userDataDir, homeDir } = launched;
  const taskRecord = (id: string) => readSavedData(userDataDir, (db) => new TaskStore(db).get(id));
  const input = page.getByRole("textbox", { name: "Task prompt" });
  await expect(input).toBeEnabled({ timeout: 30_000 });
  await input.click();
  await input.fill(`${SPAWN_PROMPT_MARKER} ${TITLE}`);
  await input.press("Enter");
  const key = await taskKey(page, TITLE);
  await expect(
    reportLine(page, key).filter({ hasText: reportSummary(CLAUDE_SWITCH_FIRST_REPORT) }),
  ).toBeVisible({ timeout: 45_000 });
  const taskId = (await page.evaluate(
    async (wanted) =>
      (await window.infinitary.tasks.board()).tasks.find((task) => task.title === wanted)?.id,
    TITLE,
  )) as string;
  expect(taskRecord(taskId)?.accountId).toBe(CLAUDE_CREW_ACCOUNT);

  // The first account's allowance is spent when the captain's next word goes out.
  spent.on = true;
  await input.click();
  await input.fill(`${STEER_PROMPT_MARKER}${TITLE}: ${CLAUDE_SWITCH_STEER}`);
  await input.press("Enter");
  await expect.poll(() => taskRecord(taskId)?.accountId, { timeout: 45_000 }).toBe(OTHER.id);
  // The other account's own folder now holds the conversation so far,
  // the captain's word that met the spent plan included.
  await expect
    .poll(() =>
      transcripts(claudeAccountFolder(homeDir, OTHER.id)).some(
        (text) => text.includes(CLAUDE_SWITCH_FIRST_REPORT) && text.includes(CLAUDE_SWITCH_STEER),
      ),
    )
    .toBe(true);
  // The other account answers the waiting word now; the spent one's reset is hours away.
  await expect(
    reportLine(page, key).filter({ hasText: reportSummary(CLAUDE_SWITCH_MOVED_REPORT) }),
  ).toBeVisible({ timeout: 45_000 });
  expect(taskRecord(taskId)?.accountId).toBe(OTHER.id);
  // The task's timeline says it moved by itself, and no card asked.
  const timeline = readSavedData(
    userDataDir,
    (db) =>
      db
        .prepare("SELECT actor, text FROM task_events WHERE task_id = ? ORDER BY at, id")
        .all(taskId) as { actor: string; text: string }[],
  );
  expect(timeline).toContainEqual({
    actor: "host",
    text: m.crewmateClaudeRanOutMoved({ from: "Personal", account: OTHER.label }),
  });
  const cards = await page.evaluate(async () =>
    (await window.infinitary.cards.list()).map((card) => card.title),
  );
  expect(cards).not.toContain(m.cardClaudeSwitchTitle({ to: OTHER.label }));
});
