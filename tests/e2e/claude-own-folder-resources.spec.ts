import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { CLAUDE_CREW_ACCOUNT, launchClaudeCrew } from "./claudeCrew";
import { claudeCodeResourcesHome } from "./homeFixtures";
import type { LaunchedApp } from "./launch";
import { claudeAccountFolder } from "./mockClaudeClient";
import { CLAUDE_CREWMATE_MARKER, SPAWN_PROMPT_MARKER } from "./mockProvider";
import { reportLine, taskKey } from "./rails";

/**
 * A Claude account signed in inside a folder of its own still works with the
 * person's own Claude Code instructions and skills, which live in the
 * Terminal's `~/.claude` (docs/claude-client.md "Each Claude account's own
 * folder", docs/personal-resources.md). The client runs with the account's
 * folder as its config folder, so it would find neither there; the app reads
 * them from the home and serves them to the crewmate itself, and copies
 * nothing into the account's folder.
 */

const MARKER = "Terminal tone marker: answer in one short paragraph.";
const SKILL_NAME = "terminal-rivet-count";
const TITLE = `write a short status note ${CLAUDE_CREWMATE_MARKER}`;

let launched: LaunchedApp | undefined;

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
});

test("a Claude crewmate on an account's own folder gets the person's ~/.claude instructions and skills", async () => {
  launched = await launchClaudeCrew({ prepareHome: claudeCodeResourcesHome(MARKER, SKILL_NAME) });
  const { page, mockProvider, homeDir } = launched;
  await page.evaluate(() => window.infinitary.settings.setPersonalResources(true));
  const crewTurns = () => {
    const headers = mockProvider?.requestHeaders() ?? [];
    return (mockProvider?.requestBodies() ?? []).filter((_, index) =>
      headers[index]?.["user-agent"]?.startsWith("claude-cli/"),
    );
  };

  const input = page.getByRole("textbox", { name: "Task prompt" });
  await expect(input).toBeEnabled({ timeout: 30_000 });
  await input.click();
  await input.fill(`${SPAWN_PROMPT_MARKER} ${TITLE}`);
  await input.press("Enter");
  await expect(reportLine(page, await taskKey(page, TITLE))).toBeVisible({ timeout: 45_000 });

  // The crewmate's model was told the person's instructions and offered their skill.
  const turns = crewTurns().filter((body) => body.includes(CLAUDE_CREWMATE_MARKER));
  expect(turns.length).toBeGreaterThan(0);
  expect(turns.some((body) => body.includes(MARKER) && body.includes(SKILL_NAME))).toBe(true);

  // It ran in the account's own folder, which holds its conversation and
  // none of the person's own files.
  const folder = claudeAccountFolder(homeDir, CLAUDE_CREW_ACCOUNT);
  expect(readdirSync(join(folder, "projects")).length).toBeGreaterThan(0);
  expect(existsSync(join(folder, "CLAUDE.md"))).toBe(false);
  expect(existsSync(join(folder, "skills"))).toBe(false);
});
