import { execFileSync } from "node:child_process";
import { expect, type Page, test } from "@playwright/test";
import { openDatabase } from "../../src/core/storage/db";
import { SettingsStore } from "../../src/core/storage/settingsStore";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import type { TaskView } from "../../src/shared/tasks";
import { REVIEW_CAREFULLY_WORDS } from "../../src/shared/vocabulary";
import { scratchDir } from "../helpers/scratchDirs";
import { seedAccountAuth, seedAccountRegistry, seedAccountStore } from "./accountFixtures";
import { type GitHubStub, seedGitHubSignIn, seedRepo, startGitHubStub } from "./githubStub";
import { answerDecisionsWithJev, startJevStandIn } from "./jevStandIn";
import { launchApp } from "./launch";
import { MOCK_MODEL_ID, MOCK_PROVIDER_ID, mockModelsJson } from "./mockModels";
import { REVIEW_CAREFULLY_MARKER, SPAWN_PROMPT_MARKER } from "./mockProvider";
import { seedHostedOrigins, seedProject } from "./projectSeed";
import { promptInput } from "./prompt";
import { expandDock, nowFrame, nowRow, openGroup, restOnRow, startedLine } from "./rails";
import { MOCK_CAREFUL_CARD_TITLE, reviewCarefully } from "./scenarios/reviewCarefully";
import { MOCK_REVIEWED_CHANGE, REVIEW_BRIEF_MARKER, reviewedTier } from "./scenarios/reviewedTier";
import { shownCard } from "./stack";
import { starterFor } from "./starters";
import { focusOn } from "./windowKeys";

/**
 * The models pinned for reviews and for plans (docs/routing.md, "A pinned
 * review or plan model"), set the way the captain sets the first mate's: one
 * row each on Settings ▸ Intelligence, beside the first mate's own. A pin is
 * tried before routing's own choice, so a review runs on the review model and
 * a task sorted as a plan runs on the plan model, while a task of another
 * kind keeps the ordinary pick.
 *
 * Data: the stand-in model under its custom provider, at every level a task
 * routes to, and a second provider whose model sits at premium only, so the
 * ladder never gives it an ordinary review or plan. Completion: the app's own
 * settings read, the task's record and the model each turn was sent to.
 */

const USUAL = `${MOCK_PROVIDER_ID}/${MOCK_MODEL_ID}`;
/** A model no sign-in here serves: kept as a pin, and passed over by routing. */
const STRANDED_REF = { provider: "xai", id: "grok-unknown-e2e" };
const STRANDED = `${STRANDED_REF.provider}/${STRANDED_REF.id}`;

async function openIntelligence(page: Page) {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tab", { name: "Intelligence" }).click();
  await expect(page.locator("[data-subscriptions]")).toBeVisible({ timeout: 15_000 });
}

test("the Review model and Plan model rows keep their pins and clear them with Automatic", async () => {
  test.setTimeout(180_000);
  const userDataDir = scratchDir("infinitary-role-model-pins-");
  const { page, close } = await launchApp({ userDataDir, withMockProvider: true });
  try {
    await openIntelligence(page);
    const row = (role: "review" | "plan") => page.locator(`[data-setting="${role}-model"]`);
    const review = row("review").getByRole("combobox");
    const plan = row("plan").getByRole("combobox");
    await expect(review).toBeVisible();
    await expect(plan).toBeVisible();

    await test.step("each row offers the models the sign-ins serve and saves its pick", async () => {
      await expect(review.locator(`option[value="${USUAL}"]`)).toHaveCount(1);
      await expect(plan.locator(`option[value="${USUAL}"]`)).toHaveCount(1);
      await review.selectOption(USUAL);
      await plan.selectOption(USUAL);
      const saved = () =>
        page.evaluate(() =>
          Promise.all([
            window.infinitary.settings.getRoleModel("review"),
            window.infinitary.settings.getRoleModel("plan"),
          ]),
        );
      await expect.poll(saved).toEqual([
        { provider: MOCK_PROVIDER_ID, id: MOCK_MODEL_ID },
        { provider: MOCK_PROVIDER_ID, id: MOCK_MODEL_ID },
      ]);
    });

    await test.step("a reopened window shows the same pins", async () => {
      await page.reload();
      await openIntelligence(page);
      await expect(row("review").getByRole("combobox")).toHaveValue(USUAL);
      await expect(row("plan").getByRole("combobox")).toHaveValue(USUAL);
    });

    await test.step("a pin nothing serves stays in its row, named as unavailable", async () => {
      await page.evaluate(
        (ref) => window.infinitary.settings.setRoleModel("review", ref),
        STRANDED_REF,
      );
      await page.reload();
      await openIntelligence(page);
      await expect(row("review").getByRole("combobox")).toHaveValue(STRANDED);
      await expect(
        row("review").getByRole("combobox").locator(`option[value="${STRANDED}"]`),
      ).toContainText("grok-unknown-e2e");
      // The plan row was never touched by the other row's write.
      await expect(row("plan").getByRole("combobox")).toHaveValue(USUAL);
    });

    await test.step("Automatic clears a pin", async () => {
      await row("review").getByRole("combobox").selectOption("");
      await row("plan").getByRole("combobox").selectOption("");
      const cleared = () =>
        page.evaluate(() =>
          Promise.all([
            window.infinitary.settings.getRoleModel("review"),
            window.infinitary.settings.getRoleModel("plan"),
          ]),
        );
      await expect.poll(cleared).toEqual([null, null]);
      await expect(row("review").getByRole("combobox")).toHaveValue("");
      await expect(row("plan").getByRole("combobox")).toHaveValue("");
    });
  } finally {
    await close();
  }
});

const REVIEWER_PROVIDER = "xai";
const REVIEWER_ID = starterFor(REVIEWER_PROVIDER, "medium");
const REVIEWER_KEY = `${REVIEWER_PROVIDER}/${REVIEWER_ID}`;
const REVIEWER_ACCOUNT = "acct_reviewer";
const REPO_ID = "repo-meterlab";
const REPO_NAME = "meterlab";

/**
 * The usual model under the stand-in's own provider at every level a task
 * routes to, and a second provider's model at premium only, so routing's
 * own ladder never gives that one an ordinary review or plan.
 */
function twoModelsJson(port: number): string {
  const config = JSON.parse(mockModelsJson(port));
  config.providers[REVIEWER_PROVIDER] = {
    ...config.providers[MOCK_PROVIDER_ID],
    models: [{ id: REVIEWER_ID, name: "Mock reviewer", input: ["text", "image"] }],
  };
  return `${JSON.stringify(config, null, 2)}\n`;
}

function seedSlots(userDataDir: string, role: "review" | "plan"): void {
  const db = openDatabase(userDataDir);
  const settings = new SettingsStore(db);
  settings.setModelSlots({
    version: 1,
    assignments: { [USUAL]: ["low", "medium", "high"], [REVIEWER_KEY]: ["premium"] },
    seen: [USUAL, REVIEWER_KEY],
  });
  settings.setRoleModel(role, { provider: REVIEWER_PROVIDER, id: REVIEWER_ID });
  db.close();
}

/** A disposable account for the pinned model's provider, so routing is offered it. */
function seedReviewerAccount(userDataDir: string): void {
  seedAccountStore(userDataDir, REVIEWER_PROVIDER, REVIEWER_ACCOUNT, { recursive: true });
  seedAccountAuth(
    userDataDir,
    REVIEWER_PROVIDER,
    REVIEWER_ACCOUNT,
    { [REVIEWER_PROVIDER]: { type: "api_key", key: "disposable-key" } },
    {},
  );
  seedAccountRegistry(
    userDataDir,
    [
      {
        id: REVIEWER_ACCOUNT,
        providerId: REVIEWER_PROVIDER,
        kind: "api_key",
        label: "Reviewer test",
        enabled: true,
        createdAt: 1,
      },
    ],
    {},
    {},
  );
}

/** The task whose title matches, once the board holds it. */
async function taskRow(page: Page, match: (task: TaskView) => boolean): Promise<TaskView> {
  const find = async () =>
    (await page.evaluate(() => window.infinitary.tasks.board())).tasks.find(match) ?? null;
  await expect.poll(find, { timeout: 30_000 }).not.toBeNull();
  return (await find()) as TaskView;
}

/** A task's record, once it reads the model it should have been given. */
function detailOf(page: Page, id: string) {
  return page.evaluate((taskId) => window.infinitary.tasks.detail(taskId), id);
}

test("a careful review runs on the model pinned for reviews, and asks no reviewer question", async () => {
  test.setTimeout(300_000);
  const userDataDir = scratchDir("infinitary-review-pin-");
  const repo = seedRepo(userDataDir);
  const repoDir = repo.repoDir;
  const github: GitHubStub = await startGitHubStub();
  github.servePull({ number: 57, ...MOCK_REVIEWED_CHANGE });
  github.headOf((branch) =>
    execFileSync("git", ["-C", repoDir, "rev-parse", `refs/heads/${branch}`], {
      encoding: "utf8",
    }).trim(),
  );
  seedGitHubSignIn(userDataDir);
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: REPO_ID,
    path: repoDir,
    name: REPO_NAME,
    setupKind: "clone",
    origin: "https://github.com/o/meterlab.git",
    runsOn: null,
    delivery: "direct-pr",
    rigor: "standard",
  });
  seedHostedOrigins(db, userDataDir);
  db.close();
  seedSlots(userDataDir, "review");
  seedReviewerAccount(userDataDir);
  // Jev abstains on every question it is asked, so the only pass this test
  // makes is whether the reviewer question reaches it at all.
  const jev = await startJevStandIn(() => undefined);
  const { page, mockProvider, close } = await launchApp({
    withMockProvider: true,
    scenarios: [reviewCarefully, reviewedTier],
    userDataDir,
    modelsJson: twoModelsJson,
    env: { ...github.env, INFINITARY_JEV_URL: jev.url },
  });
  const title = `${REPO_NAME} ${REVIEW_CAREFULLY_MARKER}`;
  try {
    await answerDecisionsWithJev(page);
    const input = promptInput(page);
    await input.click();
    await input.fill(`${SPAWN_PROMPT_MARKER} ${title}`);
    await input.press("Enter");
    const builder = await taskRow(page, (task) => task.title === title);
    await expect(startedLine(page, builder.key)).toBeVisible({ timeout: 60_000 });
    const card = shownCard(page, MOCK_CAREFUL_CARD_TITLE);
    await expect(card).toBeVisible({ timeout: 60_000 });
    await card.getByRole("button", { name: REVIEW_CAREFULLY_WORDS, exact: true }).click();

    const review = await taskRow(page, (task) => task.reviewOf === builder.id);
    // The record says the captain pinned this model, and the review ran on it.
    await expect
      .poll(async () => (await detailOf(page, review.id)).modelReason?.pinned ?? null, {
        timeout: 60_000,
      })
      .toBe(true);
    const detail = await detailOf(page, review.id);
    expect(detail.model?.endsWith(`/${REVIEWER_ID}`)).toBe(true);
    // The brief reached the pinned model's own id, not the usual model's.
    const briefed = () =>
      (mockProvider?.requestBodies() ?? []).find(
        (body) => body.includes(REVIEW_BRIEF_MARKER) && body.includes(MOCK_CAREFUL_CARD_TITLE),
      );
    await expect.poll(() => briefed() ?? null, { timeout: 60_000 }).not.toBeNull();
    expect((JSON.parse(briefed() as string) as { model: string }).model).toBe(REVIEWER_ID);
    // No reviewer question: the pin outranks every pick the question could make.
    expect(jev.asked.filter((question) => question.id === "reviewer")).toHaveLength(0);
  } finally {
    await close();
    await github.close();
    await jev.close();
  }
});

test("a task sorted as a plan runs on the model pinned for plans", async () => {
  test.setTimeout(300_000);
  const userDataDir = scratchDir("infinitary-plan-pin-");
  const db = openDatabase(userDataDir);
  const tasks = new TaskService({ db, strict: true });
  let at = Date.now() - 60_000;
  const next = () => {
    at += 1_000;
    return at;
  };
  const title = "Chart the harbour with the pinned planner";
  seedTask(tasks, {
    id: "pin-plan",
    title,
    intent: { goal: `${title}.`, userWords: `${title}.` },
    startPolicy: "on-request",
    status: "queued",
    shape: { kind: "plan", kind_source: "classifier:test", deliverable: "answer" },
    createdAt: next(),
  });
  db.close();
  seedSlots(userDataDir, "plan");
  seedReviewerAccount(userDataDir);
  const { page, close } = await launchApp({
    withMockProvider: true,
    userDataDir,
    modelsJson: twoModelsJson,
  });
  try {
    const board = await page.evaluate(() => window.infinitary.tasks.board());
    const key = (id: string) => {
      const found = board.tasks.find((task) => task.id === id)?.key;
      if (!found) throw new Error(`The board holds no task ${id}`);
      return found;
    };
    // The panel's page takes the window's focus first, as the captain's click does.
    await promptInput(page).click();
    await expandDock(page, "now");
    await openGroup(page, "backlog");
    // The panel draws its rows in a frame of its own.
    const list = nowFrame(page);
    const start = (id: string) => list.locator(`[data-now-start="${id}"]`);
    const id = "pin-plan";
    await expect(nowRow(page, key(id))).toBeVisible({ timeout: 30_000 });
    await restOnRow(page, key(id));
    // Start shows once the row rests under the pointer.
    await expect(start(id)).toHaveCSS("opacity", "1");
    await focusOn(start(id));
    await start(id).evaluate((button) => (button as HTMLElement).click());

    await expect
      .poll(async () => (await detailOf(page, "pin-plan")).modelReason?.pinned ?? null, {
        timeout: 90_000,
      })
      .toBe(true);
    const planned = await detailOf(page, "pin-plan");
    expect(planned.model?.endsWith(`/${REVIEWER_ID}`)).toBe(true);
  } finally {
    await close();
  }
});
