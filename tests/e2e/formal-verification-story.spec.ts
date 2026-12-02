import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { openDatabase } from "../../src/core/storage/db";
import { SettingsStore } from "../../src/core/storage/settingsStore";
import { TIERED_STORY_HEADINGS } from "../../src/shared/cardHeadings";
import {
  FORMAL_VERIFICATION_LABEL,
  formalVerificationNoRuleLine,
  formalVerificationStrength,
  formalVerificationSummary,
} from "../../src/shared/formalVerification";
import * as m from "../../src/shared/i18n/messages.generated";
import { MERGE_WORDS } from "../../src/shared/vocabulary";
import { scratchDir } from "../helpers/scratchDirs";
import { baseEnv } from "../helpers/standInGh";
import { cardBody } from "./frames";
import { launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { FIX_KIND_MARKER, SPAWN_PROMPT_MARKER } from "./mockProvider";
import { heroShot, regionShot } from "./pictures";
import { seedProject } from "./projectSeed";
import { promptInput } from "./prompt";
import {
  FORMAL_ASKED_MARKER,
  FORMAL_ASKED_TITLE,
  FORMAL_NO_RULE_MARKER,
  FORMAL_NO_RULE_REASON,
  FORMAL_NO_RULE_TITLE,
  FORMAL_RULE,
  FORMAL_RULE_MARKER,
  FORMAL_RULE_TITLE,
  formalVerificationStory,
} from "./scenarios/formalVerificationStory";
import { clickInBody, factsStrip, showCard, shownCard, shownEntry, stageAtRest } from "./stack";

/**
 * INF-8227, the captain's ask to make it obvious that formal verification
 * ran: a merge card names a checked rule in a labeled block and in its foot,
 * and a change with no rule says so in one line (docs/forge.md, "A formal
 * verification part"). With the formal-verification runbook on, a fix whose
 * story says nothing of it is refused and shown again with its reason.
 *
 * Its data is a disposable local project and the scripted crewmate in
 * `scenarios/formalVerificationStory.ts`. Its completion signals are the
 * merge cards' bodies, read in their frames, and their foot strips.
 */

test("a merge card names the rule formal verification checked, or why there was none", async () => {
  test.setTimeout(3 * 60_000);
  const userDataDir = scratchDir("infinitary-formal-verification-");
  const dir = join(userDataDir, "meterlab");
  const git = (...args: string[]) =>
    execFileSync("git", args, { env: baseEnv(userDataDir), stdio: "pipe" });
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
  new SettingsStore(db).setRunbookStates({ "formal-verification": true });
  db.close();
  const launched = await launchApp({
    withMockProvider: true,
    scenarios: [formalVerificationStory],
    userDataDir,
  });
  try {
    const { app, page } = launched;
    await resizeWindow(app, page, { width: 1280, height: 1600 });
    const input = promptInput(page);

    await test.step("a change with a checked rule", async () => {
      await input.fill(`${SPAWN_PROMPT_MARKER} meterlab ${FORMAL_RULE_MARKER}`);
      await input.press("Enter");
      const card = shownCard(page, FORMAL_RULE_TITLE);
      await expect(card).toBeVisible({ timeout: 60_000 });
      const frame = cardBody(page, FORMAL_RULE_TITLE);
      const block = frame.locator("[data-formal-verification]");
      await expect(block).toContainText(FORMAL_VERIFICATION_LABEL);
      await expect(block).toContainText(formalVerificationSummary(1));
      await expect(block).toContainText(FORMAL_RULE.rule);
      await expect(block).toContainText(formalVerificationStrength(FORMAL_RULE));
      await expect(block).toContainText(FORMAL_RULE.breakCheck);
      await expect(block).toContainText(FORMAL_RULE.unchecked);
      const foot = factsStrip(frame);
      await expect(foot.cell("formal")).toContainText(m.settleFormalVerification());
      await expect(foot.formal).toHaveText(m.settleFormalVerificationRules({ count: 1 }));
      await stageAtRest(page);
      await regionShot(card, test.info().outputPath("formal-rule-card.png"));
      if (process.env.INFINITARY_TASK_EVIDENCE_DIR && test.info().repeatEachIndex === 0)
        await heroShot(app, page, {
          region: block,
          // The crop runs from the Checked heading to the merge buttons so each
          // comes in whole, with the foot's Formal verification state between.
          anchors: [
            frame.getByRole("heading", { name: TIERED_STORY_HEADINGS[3], exact: true }),
            shownEntry(page).getByRole("button", { name: MERGE_WORDS.land }),
          ],
          name: "formal-verification-block",
        });
    });

    await test.step("a change with no rule", async () => {
      await input.fill(`${SPAWN_PROMPT_MARKER} meterlab ${FORMAL_NO_RULE_MARKER}`);
      await input.press("Enter");
      // The pager pages once through the cards up now; this one joins when its crewmate shows it.
      await expect(() => showCard(page, FORMAL_NO_RULE_TITLE)).toPass({ timeout: 60_000 });
      const card = shownCard(page, FORMAL_NO_RULE_TITLE);
      await expect(card).toBeVisible({ timeout: 60_000 });
      const how = cardBody(page, FORMAL_NO_RULE_TITLE).locator("details", {
        hasText: "How it was checked",
      });
      await clickInBody(how.locator("summary"));
      await expect(how).toHaveAttribute("open", "");
      await expect(how).toContainText(formalVerificationNoRuleLine(FORMAL_NO_RULE_REASON));
      const frame = cardBody(page, FORMAL_NO_RULE_TITLE);
      await expect(frame.locator("[data-formal-verification]")).toHaveCount(0);
      await expect(factsStrip(frame).cell("formal")).toHaveCount(0);
      await stageAtRest(page);
      await regionShot(card, test.info().outputPath("formal-no-rule-card.png"));
    });

    await test.step("a fix whose story says nothing while the runbook asks", async () => {
      await input.fill(`${SPAWN_PROMPT_MARKER} meterlab ${FORMAL_ASKED_MARKER} ${FIX_KIND_MARKER}`);
      await input.press("Enter");
      // The pager pages once through the cards up now; this one joins when its crewmate shows it.
      await expect(() => showCard(page, FORMAL_ASKED_TITLE)).toPass({ timeout: 60_000 });
      await expect(shownCard(page, FORMAL_ASKED_TITLE)).toBeVisible({ timeout: 60_000 });
      // The scripted crewmate shows this second story only after the refusal of its first.
      await expect(cardBody(page, FORMAL_ASKED_TITLE).locator("body")).toContainText(
        formalVerificationNoRuleLine(FORMAL_NO_RULE_REASON),
      );
    });
  } finally {
    await launched.close();
  }
});
