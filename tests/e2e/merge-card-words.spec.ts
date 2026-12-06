import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { CARRIED_OUT_WORDS } from "../../src/core/prompts/choiceCarried";
import { openDatabase } from "../../src/core/storage/db";
import { ORIGIN_NOTE_KEY } from "../../src/core/tasks/taskOrigin";
import { scratchDir } from "../helpers/scratchDirs";
import { baseEnv } from "../helpers/standInGh";
import { launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { seedProject } from "./projectSeed";
import { promptInput } from "./prompt";
import { isTaskRequest } from "./providerRequest";
import { copiesOf, firstmateTurnWith } from "./readerJourney";
import { readSavedData } from "./savedData";
import {
  MERGE_WORDS_ASK,
  MERGE_WORDS_TASK_TITLE,
  mergeWordsFiling,
} from "./scenarios/mergeWordsFiling";
import {
  RETURNING_MERGE_MARKER,
  RETURNING_MERGE_TITLE,
  returningMergeCard,
} from "./scenarios/returningMergeCard";
import { cardReply, shownCard, shownEntry } from "./stack";

// Intent: INF-9547's approved plan (question 1: wake): words the captain
// types alone in a crewmate's merge card's field reach the first mate once
// when they press Merge, as a choice the app carried out, and work the first
// mate starts from them names that card as its source; the crewmate hears
// none of them, and the merge still runs.
// Data: a disposable local project, the scripted crewmate of
// `scenarios/returningMergeCard.ts` and the scripted first mate of
// `scenarios/mergeWordsFiling.ts`, through the real app, renderer, IPC,
// inbox and task record.
// Completion: the first mate's carried-out wake holds the words once, no
// turn or steer of the merge crewmate holds them, the started
// task's saved origin is the Merge choice on that card with the words, and
// the project's main holds the crewmate's commit.
// Prerequisites: Electron and the built renderer; no account or network.
// Shared resources: none beyond its own scratch folders.
test("words typed beside Merge reach the first mate once, and the task it starts names the card", async () => {
  test.setTimeout(3 * 60_000);
  const userDataDir = scratchDir("infinitary-merge-words-");
  const dir = join(userDataDir, "meterlab");
  // The seed's git reads none of this computer's settings: no system, global or inherited -c ones.
  const git = (...args: string[]) =>
    execFileSync("git", args, { env: baseEnv(userDataDir), stdio: "pipe" }).toString();
  git("init", "--initial-branch=main", dir);
  git("-C", dir, "config", "user.name", "Test");
  git("-C", dir, "config", "user.email", "test@localhost");
  git("-C", dir, "commit", "--allow-empty", "-m", "chore: seed the meter");
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: "repo-meterlab",
    path: dir,
    name: "meterlab",
    setupKind: "init",
    origin: null,
    runsOn: null,
    delivery: "local-only",
    autonomy: false,
    rigor: "quick",
    addedAt: 1,
  });
  db.close();
  const card: { id?: string } = {};
  const launched = await launchApp({
    withMockProvider: true,
    scenarios: [returningMergeCard, mergeWordsFiling(card)],
    userDataDir,
  });
  try {
    const { app, page, mockProvider } = launched;
    if (!mockProvider) throw new Error("The journey needs its stand-in model.");
    await resizeWindow(app, page, { width: 1280, height: 1000 });

    const shown = shownCard(page, RETURNING_MERGE_TITLE);
    await test.step("the crewmate's merge card is up", async () => {
      const input = promptInput(page);
      await input.fill(`${SPAWN_PROMPT_MARKER} meterlab ${RETURNING_MERGE_MARKER}`);
      await input.press("Enter");
      await expect(shown).toBeVisible({ timeout: 60_000 });
      await shown.locator("[data-card-title]").click();
    });
    const listed = (await page.evaluate(() => window.infinitary.cards.list())).find(
      (one) => one.title === RETURNING_MERGE_TITLE,
    );
    const merge = listed?.actions.find((action) => action.effect?.kind === "merge");
    if (!listed?.taskId || !merge) throw new Error("The merge card offers no merge.");
    card.id = listed.id;
    const taskId = listed.taskId;
    const before = mockProvider.requestBodies().length;

    await test.step("the captain types an ask in the card's field and presses Merge", async () => {
      await cardReply(page).field.fill(MERGE_WORDS_ASK);
      await shownEntry(page).getByRole("button", { name: merge.label, exact: true }).click();
      await expect(shown).toHaveCount(0, { timeout: 60_000 });
    });

    await test.step("the first mate reads the words once, as a choice the app carried out", async () => {
      const heard = () =>
        firstmateTurnWith(mockProvider.requestBodies().slice(before), MERGE_WORDS_ASK);
      await expect.poll(() => heard() !== undefined, { timeout: 60_000 }).toBe(true);
      // The turn's context block also lists the Merge, words included, among
      // the captain's resolutions, which the approved plan keeps; the wake is
      // the newest user message from its carried-out lead on.
      const messages = JSON.parse(heard() ?? "{}").messages as { content: unknown }[];
      const newest = JSON.stringify(messages.at(-1)?.content ?? "");
      const wake = newest.slice(Math.max(0, newest.indexOf(CARRIED_OUT_WORDS)));
      expect(wake).toContain(CARRIED_OUT_WORDS);
      expect(copiesOf(wake, MERGE_WORDS_ASK).total).toBe(1);
    });

    await test.step("the first mate's start names the merge card, with the Merge choice and the words", async () => {
      const started = async () =>
        (await page.evaluate(() => window.infinitary.tasks.board())).tasks.find(
          (row) => row.title === MERGE_WORDS_TASK_TITLE,
        );
      await expect.poll(started, { timeout: 60_000 }).toBeDefined();
      const startedId = (await started())?.id ?? "";
      const origins = readSavedData(userDataDir, (saved) =>
        (
          saved
            .prepare("SELECT data_json FROM task_events WHERE task_id = ? ORDER BY at, id")
            .all(startedId) as { data_json: string | null }[]
        ).flatMap((row) => {
          const origin = row.data_json ? JSON.parse(row.data_json)[ORIGIN_NOTE_KEY] : undefined;
          return origin ? [origin] : [];
        }),
      );
      expect(origins).toEqual([
        expect.objectContaining({
          kind: "chose",
          cardId: listed.id,
          choice: merge.label,
          written: MERGE_WORDS_ASK,
        }),
      ]);
    });

    await test.step("the crewmate hears none of the words, and the merge ran", async () => {
      const crewHeard = mockProvider
        .requestBodies()
        .slice(before)
        .filter(
          (raw) =>
            isTaskRequest(raw, `meterlab ${RETURNING_MERGE_MARKER}`) &&
            raw.includes(MERGE_WORDS_ASK),
        );
      expect(crewHeard).toEqual([]);
      const detail = await page.evaluate((id) => window.infinitary.tasks.detail(id), taskId);
      expect(
        detail.events.filter(
          (event) => event.kind === "steered" && event.text.includes(MERGE_WORDS_ASK),
        ),
      ).toEqual([]);
      await expect
        .poll(() => git("-C", dir, "log", "--format=%s", "main"), { timeout: 60_000 })
        .toContain("fix: keep the meter file");
    });
  } finally {
    await launched.close();
  }
});
