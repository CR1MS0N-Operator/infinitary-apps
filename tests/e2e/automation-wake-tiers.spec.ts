import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import { Scheduler } from "../../src/core/orchestrator/scheduler";
import { WAKE_SILENCE_CORRECTION } from "../../src/core/orchestrator/wakeRouting";
import { openDatabase } from "../../src/core/storage/db";
import { ScheduleStore } from "../../src/core/storage/scheduleStore";
import { WakeTierStore } from "../../src/core/storage/wakeTierStore";
import { DECISION_APPROVAL_VERSION } from "../../src/shared/decisionUses";
import * as m from "../../src/shared/i18n/messages.generated";
import { scratchDir } from "../helpers/scratchDirs";
import { cardBody } from "./frames";
import { type LaunchedApp, launchApp, SHORT_TICK } from "./launch";
import type { Scenario } from "./mockProvider";
import { sinceLastUser } from "./providerRequest";
import { readSavedData } from "./savedData";
import { settingsSection } from "./settings";
import { expectNoCard, showCard, shownCard } from "./stack";
import { pressKey, runFromSearch } from "./windowKeys";

/**
 * Ambient automation's wake tiers (docs/automation.md, "Wake tiers"): every
 * handled run's outcome is sorted into act-silently, digest or interrupt by a
 * decision model calibrated on the captain's corrections. This journey is
 * the live proof of the five assigned scenarios: the app's own scheduler,
 * store, cards and history against a stand-in decision model, which proves
 * host behaviour rather than a real model's judgment.
 *
 * - Promised result: a nothing-new outcome stays in its run's history with no
 *   card; a digest outcome waits for the daily flush, which lists it once; an
 *   urgent outcome raises one card carrying the correction controls; a
 *   correction reaches the next outcome's question; and a switched-off or
 *   failing decision model takes the quiet default instead of interrupting.
 * - Data: one rule per outcome, saved through the core's own `Scheduler`
 *   before the launch with its next firing a few seconds off, and a stand-in
 *   Jev endpoint that answers the tier question by the rule it is about.
 * - Completion signal: each run's tier row, the rule's tier in Settings →
 *   Automation's history, the cards the window shows, and the facts the
 *   stand-in was asked with.
 * - Platform prerequisites: none beyond the hermetic launcher and its
 *   shortened tick.
 * - Shared resources: none; its own userData and HOME.
 */

const STUB_KEY = "ts-live-e2e-0000000000";
const OUTCOME = "Two dependencies came back out of date overnight.";
const EARLIER = "An earlier check found the licence file out of date.";
/** Each rule's name, and the tier the stand-in answers for it. */
const TIERS: Record<string, string> = {
  "Nightly audit": "silent",
  "Morning summary": "digest",
  "Urgent watch": "interrupt",
  /** The stand-in refuses this one, as an unreachable model would. */
  "Fallback watch": "fail",
};
/** A correction saved before the launch, which its rule's question must carry. */
const AUDIT_CORRECTION = "Keep this automation's outcomes quiet unless something actually broke.";
/** The words the interrupt card's correction control writes. */
const SILENCE_CORRECTION = WAKE_SILENCE_CORRECTION;

type TierStub = {
  server: Server;
  url: string;
  /** Each tier question the app asked, as the facts it carried. */
  asked: { rule: string; corrections: string }[];
};

/**
 * The stand-in decision model: it answers the wake-tier question by the rule
 * the question is about, and records the facts it was asked with, so the
 * journey reads what a later question carried.
 */
async function startTierStub(): Promise<TierStub> {
  const stub: TierStub = { server: createServer(), url: "", asked: [] };
  stub.server.on("request", (request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      let body: unknown;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        body = undefined;
      }
      const sent = body as
        | {
            questions?: Record<string, unknown>;
            state?: Record<string, string>;
          }
        | undefined;
      const questions = Object.keys(sent?.questions ?? {});
      if (!questions.includes("tier")) {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ model: "jev-1.13.0", answers: {} }));
        return;
      }
      // The state is the facts themselves, keyed by name.
      const facts = sent?.state ?? {};
      const rule = facts.automation_name ?? "";
      stub.asked.push({ rule, corrections: facts.owner_corrections ?? "" });
      const tier = TIERS[rule] ?? "digest";
      if (tier === "fail") {
        response.writeHead(503, { "content-type": "application/json" });
        response.end(JSON.stringify({ error: "unavailable" }));
        return;
      }
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          model: "jev-1.13.0",
          answers: {
            tier: {
              type: "choice",
              choice: tier,
              confidence: 0.91,
              probabilities: { [tier]: 0.91 },
            },
          },
          usage: { input_tokens: 320, output_tokens: 0 },
        }),
      );
    });
  });
  await new Promise<void>((resolve) => stub.server.listen(0, "127.0.0.1", resolve));
  const { port } = stub.server.address() as AddressInfo;
  stub.url = `http://127.0.0.1:${port}/v1/systemone`;
  return stub;
}

/** The scripted first mate: each automation run's turn ends with the outcome words. */
const automationRun: Scenario =
  () =>
  ({ body, isFirstmate, wantsStream }) => {
    if (!wantsStream || !isFirstmate) return undefined;
    const { user, results } = sinceLastUser(body);
    if (!/\[fm-op\]/.test(user) || !/scheduled by automation/.test(user)) return undefined;
    if (results.length > 0) return undefined;
    return { text: OUTCOME };
  };

type OutcomeRow = {
  run_id: number;
  schedule_id: string;
  tier: string;
  source: string;
  found: string;
};

function outcomes(userDataDir: string): OutcomeRow[] {
  return readSavedData(
    userDataDir,
    (db) =>
      db
        .prepare(
          "SELECT run_id, schedule_id, tier, source, found FROM wake_outcomes ORDER BY run_id",
        )
        .all() as OutcomeRow[],
  );
}

function corrections(
  userDataDir: string,
): { schedule_id: string; correction: string; text: string }[] {
  return readSavedData(
    userDataDir,
    (db) =>
      db
        .prepare("SELECT schedule_id, correction, text FROM wake_corrections ORDER BY id")
        .all() as { schedule_id: string; correction: string; text: string }[],
  );
}

function hostCards(userDataDir: string): { id: string; title: string }[] {
  return readSavedData(
    userDataDir,
    (db) =>
      db
        .prepare("SELECT id, title FROM cards WHERE id LIKE 'wake-%' ORDER BY created_at, id")
        .all() as { id: string; title: string }[],
  );
}

/**
 * Saves one rule whose first firing is the given distance away, so a run
 * settles inside the journey: the rules the app lets a person save recur no
 * faster than every fifteen minutes, so the seed moves the first firing.
 */
function seedRule(userDataDir: string, name: string, firstFiringMs: number): string {
  const db = openDatabase(userDataDir);
  const scheduler = new Scheduler({
    store: new ScheduleStore(db),
    notify: () => null,
    broadcastEvent: () => {},
  });
  const rule = scheduler.create(
    { kind: "every", minutes: 15 },
    "Check the dependency feed and say what changed.",
    true,
    name,
  );
  db.prepare("UPDATE schedules SET next_fire = ? WHERE id = ?").run(
    Date.now() + firstFiringMs,
    rule.id,
  );
  db.close();
  return rule.id;
}

/** Turns Jev on and approves the wake-tier use, through the channels Settings drives. */
async function allowWakeTier(app: LaunchedApp): Promise<void> {
  await app.page.evaluate(
    async ({ key, approve }) => {
      await window.infinitary.models.setDecisionKey("jev", key);
      await window.infinitary.models.setDecisions({
        version: 1,
        answerer: { kind: "native", id: "jev" },
        egress: { jev: { enabled: true, consentedVersion: 1 } },
      });
      await window.infinitary.models.setDecisionUse({
        id: "wake-tier",
        on: true,
        approve,
        agreed: 1,
      });
    },
    { key: STUB_KEY, approve: DECISION_APPROVAL_VERSION },
  );
}

/** One rule's tier as Settings → Automation's history shows it. */
async function historyTier(app: LaunchedApp, ruleId: string): Promise<string> {
  await runFromSearch(app.app, app.page, "settings.automation");
  const tab = settingsSection(app.page, "automation");
  await pressKey(
    tab.locator(`[data-automation-row="${ruleId}"]`).getByRole("button").first(),
    "Enter",
  );
  await pressKey(tab.locator('[data-automation-tab="history"]'), "Enter");
  const tier = tab.locator("[data-automation-run-tier]").first();
  await expect(tier).toBeVisible({ timeout: 30_000 });
  return (await tier.textContent())?.trim() ?? "";
}

test("every outcome is sorted by its tier, corrected by the captain's words, and never interrupted by a failure", async () => {
  // Four rules wait out their seeded first firing before the journey can
  // read their outcomes, so it outlasts several defaults.
  test.setTimeout(360_000);
  const stub = await startTierStub();
  const userDataDir = scratchDir("infinitary-wake-tiers-");
  const rules = Object.fromEntries(
    // Two and a half minutes out: the consent below is given right after the
    // launch, well before any rule fires, so every outcome is asked with the
    // use on. Nothing may move a rule once the app runs, since the core is the
    // one writer of the saved data then.
    Object.keys(TIERS).map((name) => [name, seedRule(userDataDir, name, 150_000)]),
  ) as Record<string, string>;
  // A digest row that arrived before the last daily flush, so this app's own
  // tick carries it out in one card: the flush is 07:00 local, which a run
  // started now cannot reach inside a test.
  const seedDb = openDatabase(userDataDir);
  const earlier = Date.now() - 3 * 24 * 60 * 60 * 1000;
  new WakeTierStore(seedDb).record({
    runId: 9001,
    scheduleId: rules["Morning summary"] as string,
    at: earlier,
    tier: "digest",
    source: "model",
    found: EARLIER,
  });
  // A correction saved before the launch: the question about its rule carries
  // it, which is how the captain's press reaches the next outcome.
  new WakeTierStore(seedDb).correct({
    scheduleId: rules["Nightly audit"] as string,
    runId: null,
    at: Date.now(),
    tier: "interrupt",
    correction: "quieter",
    text: AUDIT_CORRECTION,
  });
  seedDb.close();

  const app = await launchApp({
    userDataDir,
    withMockProvider: true,
    scenarios: [automationRun],
    // This computer runs a Wayland session type over an X display, which
    // Electron would otherwise read as a Wayland desktop and refuse to start on.
    args: ["--ozone-platform=x11"],
    env: { ...SHORT_TICK, INFINITARY_JEV_URL: stub.url, XDG_SESSION_TYPE: "x11" },
  });
  try {
    await allowWakeTier(app);

    // The flush's own card: the outcome that waited goes out once, with its
    // rule and what it found, and nothing else joins it.
    await expect
      .poll(() => hostCards(userDataDir), { timeout: 120_000 })
      .toEqual([expect.objectContaining({ id: "wake-digest" })]);
    // Its words are in the card's own body frame, which the window draws.
    const digest = cardBody(app.page, m.wakeDigestTitle());
    await expect(digest.getByText(EARLIER)).toBeVisible({ timeout: 30_000 });
    // The rule names the row and its checkbox's label, so the first is the row.
    await expect(digest.getByText("Morning summary").first()).toBeVisible();
    await app.page.screenshot({ path: test.info().outputPath("wake-digest-card.png") });
    // The digest card sits in front of the stack, so it is handled first: its
    // Got it sends the unticked rows and takes it down, and only then can the
    // interrupt card's controls take a press.
    const digestChoices = shownCard(app.page, m.wakeDigestTitle()).locator(
      "[data-card-actions] [data-card-choice]",
    );
    await pressKey(digestChoices.first(), "Enter");
    await expectNoCard(app.page, m.wakeDigestTitle());

    // Every rule's first run settles and takes its tier.
    await expect.poll(() => outcomes(userDataDir), { timeout: 300_000 }).toHaveLength(4);
    // Every question named its own rule, which is how the stand-in chose.
    test.info().attach("tier-questions", {
      body: JSON.stringify(stub.asked, null, 2),
      contentType: "application/json",
    });
    expect([...new Set(stub.asked.map((ask) => ask.rule))].sort()).toEqual(
      Object.keys(TIERS).sort(),
    );
    const audit = stub.asked.find((ask) => ask.rule === "Nightly audit");
    expect(audit?.corrections).toContain(AUDIT_CORRECTION);
    const tiers = Object.fromEntries(
      outcomes(userDataDir).map((row) => [row.schedule_id, row]),
    ) as Record<string, OutcomeRow>;
    expect(tiers[rules["Nightly audit"] as string]).toMatchObject({
      tier: "silent",
      source: "model",
    });
    expect(tiers[rules["Morning summary"] as string]).toMatchObject({
      tier: "digest",
      source: "model",
    });
    expect(tiers[rules["Urgent watch"] as string]).toMatchObject({
      tier: "interrupt",
      source: "model",
    });
    // A model that refused to answer takes the quiet default, never an interrupt.
    expect(tiers[rules["Fallback watch"] as string]).toMatchObject({
      tier: "digest",
      source: "default",
    });

    // The urgent outcome raised one card naming its rule, with the controls
    // that quiet this kind of outcome.
    const cards = hostCards(userDataDir);
    const interrupt = cards.find((card) => card.id.startsWith("wake-interrupt-"));
    expect(interrupt?.title).toContain("Urgent watch");
    // The digest card may draw in front of it, so the stack is paged to the
    // interrupt card before the captain's press.
    const interruptTitle = m.wakeInterruptTitle({ rule: "Urgent watch" });
    await showCard(app.page, interruptTitle);
    const shown = shownCard(app.page, interruptTitle);
    // Its three controls: got it, quieter, and silence for this automation. The
    // footer also offers a reply, which is no choice of the card's. The quiet
    // control moves beside the field when the footer is lifted, so both
    // places the card's buttons stand are read.
    const choices = shown.locator(
      ":is([data-card-actions], [data-card-lifted]) [data-card-choice]",
    );
    await expect(choices).toHaveCount(3);
    // The footer draws the quiet group first, so the controls are never from
    // this automation, quieter, then got it: the press finds its own by name.
    const silence = choices.filter({ hasText: m.wakeInterruptSilence() });
    await expect(silence).toHaveCount(1);
    await app.page.screenshot({ path: test.info().outputPath("wake-interrupt-card.png") });

    // The captain's correction: this rule's outcomes may wait for the digest.
    await pressKey(silence, "Enter");
    await expect
      .poll(() => corrections(userDataDir), { timeout: 30_000 })
      .toEqual([
        expect.objectContaining({
          schedule_id: rules["Nightly audit"],
          text: AUDIT_CORRECTION,
        }),
        expect.objectContaining({
          schedule_id: rules["Urgent watch"],
          text: SILENCE_CORRECTION,
        }),
      ]);

    // The silent rule raised no card of its own: its outcome is only in the
    // history, carrying the tier it was sorted into.
    expect(cards.filter((card) => card.id !== "wake-digest")).toHaveLength(1);
    expect(await historyTier(app, rules["Nightly audit"] as string)).toBe(m.automationWakeSilent());
    await app.page.screenshot({ path: test.info().outputPath("wake-history-tier.png") });
  } finally {
    await stub.server.close();
    await app.close();
  }
});

test("with the wake-tier use off, outcomes take the quiet default and never interrupt", async () => {
  test.setTimeout(180_000);
  const stub = await startTierStub();
  const userDataDir = scratchDir("infinitary-wake-use-off-");
  const ruleId = seedRule(userDataDir, "Urgent watch", 5_000);
  const app = await launchApp({
    userDataDir,
    withMockProvider: true,
    scenarios: [automationRun],
    // This computer runs a Wayland session type over an X display, which
    // Electron would otherwise read as a Wayland desktop and refuse to start on.
    args: ["--ozone-platform=x11"],
    env: { ...SHORT_TICK, INFINITARY_JEV_URL: stub.url, XDG_SESSION_TYPE: "x11" },
  });
  try {
    // No consent: the use stays off, so no question is asked at all.
    await expect.poll(() => outcomes(userDataDir), { timeout: 300_000 }).toHaveLength(1);
    expect(outcomes(userDataDir)[0]).toMatchObject({
      schedule_id: ruleId,
      tier: "digest",
      source: "default",
    });
    expect(stub.asked).toEqual([]);
    expect(hostCards(userDataDir)).toEqual([]);
    await app.page.screenshot({ path: test.info().outputPath("wake-use-off.png") });
  } finally {
    await stub.server.close();
    await app.close();
  }
});
