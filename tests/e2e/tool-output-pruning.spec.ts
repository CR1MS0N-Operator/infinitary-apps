import { copyFileSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { appPathsFor, crewmateSessionsDir } from "../../src/core/paths";
import { scratchDir } from "../helpers/scratchDirs";
import type { ScriptedCall } from "../helpers/scriptedCalls";
import {
  chooseWhereFirstMateLives,
  committedStageGreeting,
  putAwayFirstCrewmateNote,
} from "./firstLaunch";
import { gitIdentityHome } from "./homeFixtures";
import { launchApp } from "./launch";
import { writeMockClaudeClient } from "./mockClaudeClient";
import { mockProviderOverrideModelsJson } from "./mockModels";
import { type Scenario, SPAWN_PROMPT_MARKER } from "./mockProvider";
import { watchFirstCrewmateDismissal } from "./noteDismissalWitness";
import { promptInput } from "./prompt";
import { providerMessages } from "./providerRequest";
import { taskKey } from "./rails";

/**
 * A long conversation's old tool results are pruned in the request only
 * (INA2-71's policy, `src/core/pi/toolOutputPruning.ts`): the crewmate runs
 * ten bash commands whose kept output is the shell's whole cap, and by the
 * eighth result the prompt is past 60,000 tokens with a fifth of it freed,
 * so the request carries stubs. The session file Pi saved keeps every
 * result whole and holds the prune's own entry, which is the D2 promise:
 * only the request changes.
 */

const PROJECT = "bigreadings";
const KEY_PROVIDER = "xai";
const BIG_READING_MARKER = "print the long readings";
/** Ten results: the newest six stay, and the two oldest are worth a fifth of the prompt. */
const CALLS = 10;
/** The shell's own output cap (`src/core/jobs/jobManager.ts`), so each result is kept whole. */
const KEPT_OUTPUT_CHARS = 32_768;

const reading = (): ScriptedCall => ({
  name: "bash",
  args: { command: `head -c ${KEPT_OUTPUT_CHARS + 4_096} /dev/zero | tr '\\0' 'x'` },
});

/** The crewmate asks for one more long reading until ten are in, then stops. */
function longReadings(): Scenario {
  return () =>
    ({ body, isFirstmate, wantsStream }) => {
      if (isFirstmate || !wantsStream || !body.includes(BIG_READING_MARKER)) return undefined;
      const results = providerMessages(body).filter((message) => message.role === "tool").length;
      if (results >= CALLS) return { text: "All ten readings are in." };
      return { calls: [reading()] };
    };
}

test("a long crewmate turn stubs old tool results in the request while the session file keeps them", async () => {
  test.setTimeout(4 * 60_000);
  const launched = await launchApp({
    withMockProvider: true,
    modelsJson: (port) => mockProviderOverrideModelsJson(port, KEY_PROVIDER),
    scenarios: [longReadings()],
    prepareHome: gitIdentityHome("Big Readings", "big-readings@localhost"),
    env: { INFINITARY_CLAUDE_CLI: writeMockClaudeClient(scratchDir("infinitary-claude-stub-")) },
    // Electron on Linux prefers Wayland, which the e2e display does not serve: the
    // suite runs on X11, so the app must use it too.
    args: process.platform === "linux" ? ["--ozone-platform=x11"] : [],
  });
  try {
    const { page, mockProvider, userDataDir } = launched;
    if (!mockProvider) throw new Error("The journey needs its stand-in provider.");
    const input = promptInput(page);
    const gate = page.locator("[data-first-run-gate]");

    await expect(gate).toHaveAttribute("data-first-run-gate", "open", { timeout: 20_000 });
    await chooseWhereFirstMateLives(page, "here");
    await gate.locator(`[data-connect-provider="${KEY_PROVIDER}"]`).click();
    await gate.locator("[data-connect-method]").getByRole("button", { name: "API key" }).click();
    const aside = gate.locator("[data-connect-aside]");
    await aside.locator("input[type='password']").fill("xai-big-readings");
    await aside.getByRole("button", { name: "Submit" }).click();
    await expect(input).toBeEnabled();
    await committedStageGreeting(page);

    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("tab", { name: "Projects", exact: true }).click();
    const add = page.locator("[data-add-project]");
    await add.getByRole("button", { name: "New project", exact: true }).click();
    await add.getByLabel("Name", { exact: true }).fill(PROJECT);
    await add.getByRole("button", { name: "Start project" }).click();
    await expect
      .poll(async () =>
        (await page.evaluate(() => window.infinitary.repos.list())).some(
          (repo) => repo.name === PROJECT,
        ),
      )
      .toBe(true);
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(input).toBeVisible();

    const title = `${PROJECT} ${BIG_READING_MARKER}`;
    const finishWitness = await watchFirstCrewmateDismissal(launched.app, page);
    let key: string;
    try {
      await input.fill(`${SPAWN_PROMPT_MARKER} ${title}`);
      await input.press("Enter");
      key = await taskKey(page, title);
      await putAwayFirstCrewmateNote(page);
    } finally {
      await finishWitness();
    }
    const board = await page.evaluate(() => window.infinitary.tasks.board());
    const task = board.tasks.find((row) => row.key === key);
    if (!task) throw new Error("The started task is not on the board.");

    const sessions = crewmateSessionsDir(appPathsFor(userDataDir), task.id);
    const sessionFile = () =>
      existsSync(sessions)
        ? readdirSync(sessions).find(
            (name) => name.endsWith(".jsonl") && !name.endsWith(".served.jsonl"),
          )
        : undefined;
    await expect.poll(() => sessionFile(), { timeout: 60_000 }).toBeDefined();
    const path = join(sessions, sessionFile() ?? "");

    /** The session's saved entries, by kind. */
    const entries = () =>
      readFileSync(path, "utf8")
        .split("\n")
        .filter((line) => line.trim() !== "")
        .map((line) => JSON.parse(line) as Record<string, unknown>);
    const prunes = () =>
      entries().filter(
        (entry) => entry.type === "custom" && entry.customType === "tool-output-prune",
      );
    await expect.poll(() => prunes().length, { timeout: 90_000 }).toBeGreaterThan(0);

    // The request was stubbed, and the file was not: every bash result stays whole.
    await expect
      .poll(
        () => mockProvider.requestBodies().some((body) => body.includes("[Pruned to save tokens:")),
        {
          timeout: 30_000,
        },
      )
      .toBe(true);
    const bashResults = entries()
      .filter((entry) => entry.type === "message")
      .map((entry) => entry.message as { role?: string; toolName?: string; content?: unknown })
      .filter((message) => message.role === "toolResult" && message.toolName === "bash");
    expect(bashResults.length).toBeGreaterThanOrEqual(CALLS);
    for (const result of bashResults) {
      const text = Array.isArray(result.content)
        ? (result.content as { text?: string }[]).map((block) => block.text ?? "").join("")
        : "";
      expect(text.length).toBeGreaterThanOrEqual(KEPT_OUTPUT_CHARS);
    }
    const [prune] = prunes();
    expect(prune?.data).toMatchObject({
      ids: expect.any(Array),
      chars: expect.any(Number),
      freedTokens: expect.any(Number),
      reason: expect.any(String),
      breakEven: expect.any(Number),
    });
    copyFileSync(path, test.info().outputPath("session.jsonl"));
  } finally {
    await launched.close();
  }
});
