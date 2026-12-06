import { expect, test } from "@playwright/test";
import { FIRST_CREWMATE_TITLE } from "@shared/firstCrewmateNote";
import { STAGE_GREETING_TITLE } from "@shared/stageGreeting";
import { WELCOME_BODY, WELCOME_CHAPTERS, WELCOME_STARTERS, WELCOME_TITLE } from "@shared/welcome";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import { SettingsStore } from "../../src/core/storage/settingsStore";
import { scratchDir } from "../helpers/scratchDirs";
import { chooseWhereFirstMateLives, committedStageGreeting } from "./firstLaunch";
import { cardBody } from "./frames";
import { gitIdentityHome } from "./homeFixtures";
import { type LaunchedApp, launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { writeMockClaudeClient } from "./mockClaudeClient";
import { mockProviderOverrideModelsJson } from "./mockModels";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { windowShot } from "./pictures";
import { promptInput } from "./prompt";
import { startedLine, taskKey } from "./rails";
import {
  FIRST_CREWMATE_ASK,
  FIRST_CREWMATE_CARD_TITLE,
  firstCrewmateCard,
} from "./scenarios/firstCrewmateCard";
import { cardReply, expectNoCard, shownCard, stageAtRest } from "./stack";
import { pressKey } from "./windowKeys";

/**
 * The first crewmate's note (INF-5532's approved plan; INF-9573's approved
 * note-arrival choice; docs/first-launch.md "The first crewmate's note"):
 * when a new person's first crewmate starts, the app shows one note that says
 * the work goes on in the background and that cards are the part that needs
 * them, and puts away the welcome if it is still up; when that crewmate's
 * first card arrives while the note is still up, the note steps aside so the
 * card takes the open stage.
 *
 * Its data is a fresh profile and HOME, a git identity in that HOME, the
 * stand-in behind the key the gate signs in, and a crewmate whose first
 * card the journey holds until it has read the note
 * (`tests/e2e/scenarios/firstCrewmateCard.ts`). It shares no sign-in,
 * keychain, account or folder with another journey and needs no Mac. Its
 * completion signal is a second crewmate started after a restart with no
 * second note, the record still naming the first note.
 */

const KEY_PROVIDER = "xai";

const picture = (name: string) => test.info().outputPath(`${name}.png`);

const openTitles = async (page: LaunchedApp["page"]) =>
  (await page.evaluate(() => window.infinitary.cards.list())).map((card) => card.title);

/**
 * What a card's stage part drew (INF-5609: the first-run cards show the
 * center's own first mate and crew, smaller): for each canvas under the
 * host, how many of its pixels hold paint and a digest of them, so two reads
 * apart show whether the drawing moves.
 */
const stageReading = (host: ReturnType<ReturnType<typeof cardBody>["locator"]>) =>
  host.locator("canvas").evaluateAll((canvases) =>
    (canvases as HTMLCanvasElement[]).map((canvas) => {
      const ctx = canvas.getContext("2d");
      if (!ctx || canvas.width === 0 || canvas.height === 0) return { painted: 0, digest: 0 };
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let painted = 0;
      let digest = 0;
      for (let i = 3; i < data.length; i += 4) {
        const alpha = data[i] ?? 0;
        if (alpha > 0) painted++;
        digest = (digest * 31 + alpha + (data[i - 1] ?? 0)) % 1_000_000_007;
      }
      return { painted, digest };
    }),
  );

/** As many of the host's canvases as `painted` hold paint, and a later read differs: it is live. */
async function expectLiveStage(host: Parameters<typeof stageReading>[0], painted: number) {
  await expect
    .poll(async () => (await stageReading(host)).filter((c) => c.painted > 0).length)
    .toBe(painted);
  const first = (await stageReading(host)).map((c) => c.digest).join();
  await expect
    .poll(async () => (await stageReading(host)).map((c) => c.digest).join())
    .not.toBe(first);
}

const launch = (profile?: { userDataDir: string; homeDir: string }) =>
  launchApp({
    withMockProvider: true,
    // The base runtime serves no model, so the gate shows; the key the gate
    // signs in reads the same file and sends every turn to the stand-in.
    modelsJson: (port) => mockProviderOverrideModelsJson(port, KEY_PROVIDER),
    scenarios: [firstCrewmateCard],
    ...(profile ?? { prepareHome: gitIdentityHome("New Person", "new-person@localhost") }),
    env: { INFINITARY_CLAUDE_CLI: writeMockClaudeClient(scratchDir("infinitary-claude-stub-")) },
  });

test("a new person's first crewmate shows its note once, in place of the welcome", async () => {
  test.setTimeout(3 * 60_000);
  let launched = await launch();
  try {
    const { app, page, mockProvider } = launched;
    if (!mockProvider) throw new Error("The journey needs its stand-in provider.");
    await resizeWindow(app, page, { width: 1280, height: 900 });
    const input = promptInput(page);

    await test.step("a key signed in through the gate brings the stage greeting with no welcome card", async () => {
      const gate = page.locator("[data-first-run-gate]");
      await expect(gate).toHaveAttribute("data-first-run-gate", "open", { timeout: 20_000 });
      await chooseWhereFirstMateLives(page, "here");
      await gate.locator(`[data-connect-provider="${KEY_PROVIDER}"]`).click();
      await gate.locator("[data-connect-method]").getByRole("button", { name: "API key" }).click();
      const aside = gate.locator("[data-connect-aside]");
      await aside.locator("input[type='password']").fill("xai-first-crewmate");
      await aside.getByRole("button", { name: "Submit" }).click();
      await expect(input).toBeEnabled();
      await committedStageGreeting(page);
      await expect(page.locator("[data-stage-greeting-title]")).toHaveText(STAGE_GREETING_TITLE);
      await expectNoCard(page, WELCOME_TITLE);
    });

    let noteId = "";
    await test.step("the first ask clears the greeting and the first crewmate's start shows the note", async () => {
      await page.locator('[data-stage-starter="build"]').click();
      await expect(input).toHaveValue("Build me ");
      await input.fill(`${SPAWN_PROMPT_MARKER} ${FIRST_CREWMATE_ASK}`);
      await input.press("Enter");
      await expect(page.locator("[data-stage-greeting]")).toHaveCount(0);
      await expect(startedLine(page, await taskKey(page, FIRST_CREWMATE_ASK))).toBeVisible({
        timeout: 30_000,
      });
      await expect(shownCard(page, FIRST_CREWMATE_TITLE)).toBeVisible();
      await expectNoCard(page, WELCOME_TITLE);
      expect(await openTitles(page)).toEqual([FIRST_CREWMATE_TITLE]);
      const cards = await page.evaluate(() => window.infinitary.cards.list());
      expect(cards[0]).toMatchObject({ author: "firstmate", actions: [], width: "regular" });
      // The captain's choice on INF-7001's review: the note takes a reply the first mate answers.
      expect(cards[0]).not.toHaveProperty("replies");
      await expect(cardReply(page).field).toBeVisible();
      noteId = cards[0]?.id ?? "";
      const record = await page.evaluate(() => window.infinitary.app.firstRun());
      expect(record.firstCrewmateNoteId).toBe(noteId);
      const body = cardBody(page, FIRST_CREWMATE_TITLE);
      await expect(body.locator('[data-part="now"]')).toBeVisible();
      await expect(body.locator('[data-part="later"]')).toBeVisible();
      // The send-off stage draws the first mate between a crew layer behind
      // it and one in front, the crewmate on one of them at a time, and the
      // Now panel's crewmate is live in place of its still.
      await expect(body.locator('[data-inf-stage="sendoff"] canvas')).toHaveCount(3);
      await expectLiveStage(body.locator('[data-inf-stage="sendoff"]'), 2);
      await expectLiveStage(body.locator('[data-inf-stage="crewmate"]'), 1);
      await expect(body.locator("[data-inf-stage-still]")).toBeHidden();
      await stageAtRest(page);
      await windowShot(page, picture("1-note"));
    });

    // Source: user feedback that the first answer hid behind a first-run card as 1 NEW (INF-9573).
    await test.step("the crewmate's first card takes the stage while the note is up", async () => {
      await expect.poll(() => mockProvider.heldThreadAnswers(), { timeout: 30_000 }).toBe(1);
      mockProvider.releaseThreadAnswer();
      await expect(shownCard(page, FIRST_CREWMATE_CARD_TITLE)).toBeVisible({ timeout: 30_000 });
      await expectNoCard(page, FIRST_CREWMATE_TITLE);
      expect(await openTitles(page)).toEqual([FIRST_CREWMATE_CARD_TITLE]);
      const past = await page.evaluate((id) => window.infinitary.cards.past(id), noteId);
      expect(past).toMatchObject({
        id: noteId,
        title: FIRST_CREWMATE_TITLE,
        ending: { how: "host-withdrawal", by: "host" },
      });
      await stageAtRest(page);
      await windowShot(page, picture("2-first-card"));
    });

    await test.step("after a restart, a second crewmate starts with no second note", async () => {
      const { userDataDir, homeDir } = launched;
      await launched.close();
      launched = await launch({ userDataDir, homeDir });
      const again = launched.page;
      const firstCard = shownCard(again, FIRST_CREWMATE_CARD_TITLE);
      await expect(firstCard).toBeVisible({ timeout: 20_000 });
      // The captain's choice on INF-9608's review: put the first card away so
      // the second crewmate's open stage still checks the crew's Working state
      // word end to end.
      await firstCard.getByRole("button", { name: "Keep the fix" }).click();
      await expectNoCard(again, FIRST_CREWMATE_CARD_TITLE);
      const second = `${FIRST_CREWMATE_ASK} again`;
      await promptInput(again).fill(`${SPAWN_PROMPT_MARKER} ${second}`);
      await promptInput(again).press("Enter");
      await expect(startedLine(again, await taskKey(again, second))).toBeVisible({
        timeout: 30_000,
      });
      // A note would commit in the same step that tells the window of the start.
      expect(await openTitles(again)).not.toContain(FIRST_CREWMATE_TITLE);
      await expect(again.locator('[data-crew-state-word="working"][data-on="true"]')).toBeVisible({
        timeout: 20_000,
      });
      const record = await again.evaluate(() => window.infinitary.app.firstRun());
      expect(record.firstCrewmateNoteId).toBe(noteId);
    });
  } finally {
    await launched.close();
  }
});

// Captain's answer to INF-9604 F10: keep a short end-to-end journey on a seeded old profile
// confirming a saved How we work card still shows and steps aside for the first crewmate's note.
test("an existing profile keeps its saved How we work card until the first crewmate's note takes its place", async () => {
  test.setTimeout(2 * 60_000);
  const userDataDir = scratchDir("infinitary-saved-welcome-");
  const savedAt = Date.now() - 60_000;
  const db = openDatabase(userDataDir);
  new CardStore(db).upsert({
    id: "card-saved-welcome",
    title: WELCOME_TITLE,
    author: "firstmate",
    priority: 50,
    meta: "firstmate",
    body: WELCOME_BODY,
    status: "ready",
    createdAt: savedAt,
    actions: [],
    replies: false,
    width: "regular",
  });
  new SettingsStore(db).setFirstRun({
    welcomedAt: savedAt,
    firstTurnAt: null,
    welcomeState: "consumed",
    welcomeCardId: "card-saved-welcome",
    firstCrewmateAt: null,
  });
  db.close();

  const launched = await launchApp({
    userDataDir,
    withMockProvider: true,
    scenarios: [firstCrewmateCard],
    prepareHome: gitIdentityHome("Old Profile", "old-profile@localhost"),
    env: { INFINITARY_CLAUDE_CLI: writeMockClaudeClient(scratchDir("infinitary-claude-stub-")) },
  });
  try {
    const { page, mockProvider } = launched;
    if (!mockProvider) throw new Error("The journey needs its stand-in provider.");
    await expect(shownCard(page, WELCOME_TITLE)).toBeVisible({ timeout: 20_000 });
    const frame = cardBody(page, WELCOME_TITLE);
    const figure = frame.locator("figure[data-chapter]");
    await expect(figure).toBeVisible({ timeout: 20_000 });
    await expect(cardReply(page).field).toHaveCount(0);
    await expect(page.locator("[data-stage-greeting]")).toHaveCount(0);
    const record = await page.evaluate(() => window.infinitary.app.firstRun());
    expect(record).toMatchObject({
      gateOpen: false,
      welcomeState: "consumed",
      welcomeCardId: "card-saved-welcome",
    });
    expect(record.greetingState).toBeUndefined();

    // Next and Back step the chapter by keys.
    const next = frame.getByRole("button", { name: "Next" });
    const back = frame.getByRole("button", { name: "Back" });
    await expect(figure).toHaveAttribute("data-chapter", "1");
    await expect(figure.locator("[data-count]")).toHaveText(`1 / ${WELCOME_CHAPTERS}`);
    await expect(back).toHaveAttribute("aria-disabled", "true");
    await pressKey(next, "Enter");
    await expect(figure).toHaveAttribute("data-chapter", "2");
    await expect(figure.locator("[data-count]")).toHaveText(`2 / ${WELCOME_CHAPTERS}`);
    await pressKey(back, "Enter");
    await expect(figure).toHaveAttribute("data-chapter", "1");
    await expect(figure.locator("[data-count]")).toHaveText(`1 / ${WELCOME_CHAPTERS}`);

    // A starter puts its words in the message box by keys, caret after them, sending nothing.
    const input = promptInput(page);
    const requests = mockProvider.requests();
    const [clone] = WELCOME_STARTERS;
    await pressKey(frame.getByRole("button", { name: clone.label }), "Enter");
    await expect(input).toBeFocused();
    await expect(input).toHaveValue(clone.words);
    expect(await input.evaluate((field: HTMLTextAreaElement) => field.selectionStart)).toBe(
      clone.words.length,
    );
    await expect(shownCard(page, WELCOME_TITLE)).toBeVisible();
    expect(mockProvider.requests()).toBe(requests);
    expect((await page.evaluate(() => window.infinitary.app.firstRun())).firstTurnAt).toBeNull();

    await input.fill(`${SPAWN_PROMPT_MARKER} ${FIRST_CREWMATE_ASK}`);
    await input.press("Enter");
    await expect(startedLine(page, await taskKey(page, FIRST_CREWMATE_ASK))).toBeVisible({
      timeout: 30_000,
    });
    await expect(shownCard(page, FIRST_CREWMATE_TITLE)).toBeVisible();
    await expectNoCard(page, WELCOME_TITLE);
    expect(await openTitles(page)).toEqual([FIRST_CREWMATE_TITLE]);
  } finally {
    await launched.close();
  }
});
