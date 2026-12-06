import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "@playwright/test";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { scratchDir } from "../helpers/scratchDirs";
import { seedAccountRegistry } from "./accountFixtures";
import { cardBody } from "./frames";
import { launchApp } from "./launch";
import { heroShot, regionShot } from "./pictures";

/**
 * A throwaway picture script (docs/testing.md, "A hero picture"): never
 * committed. It seeds the saved state a rate-limited model leaves behind - a
 * custom connection whose one model the provider asked to slow down, a
 * running crewmate task routed to that model, and the crewmate's card with a
 * reply the captain left - and photographs the line its thread writes.
 */
const ACCOUNT = "acct_slow_down";
const PROVIDER = "fm-custom-0123456789abcdef";
const MODEL = "operator-model";
const TASK = "task-slow-down";
const CARD = "card-slow-down";
const TITLE = "Tide table charted";

test("the thread of a held model says it waits a moment", async () => {
  test.setTimeout(4 * 60_000);
  const userDataDir = scratchDir("infinitary-slowdown-");
  const now = Date.now();
  mkdirSync(join(userDataDir, "accounts"), { recursive: true, mode: 0o700 });
  seedAccountRegistry(
    userDataDir,
    [
      {
        id: ACCOUNT,
        providerId: PROVIDER,
        kind: "custom_api",
        label: "Devon gateway",
        enabled: true,
        createdAt: now - 86_400_000,
        slowDownHolds: { [MODEL]: { since: now - 5_000, endsAt: now + 600_000, refusals: 1 } },
      },
    ],
    {},
    { mode: 0o600 },
  );
  const db = openDatabase(userDataDir);
  const tasks = new TaskService({ db });
  // A running task is the only kind with a work posture, and the hold is read
  // off that posture to write the thread's waiting line.
  seedTask(tasks, {
    id: TASK,
    title: "Chart the harbour tide table",
    prompt: "chart the harbour tide table",
    status: "running",
    accountId: ACCOUNT,
    model: { provider: PROVIDER, id: MODEL },
  });
  new CardStore(db).upsert({
    id: CARD,
    author: "crewmate",
    taskId: TASK,
    priority: 100,
    title: TITLE,
    meta: "crewmate",
    body: "<p>The harbour's tide table is charted for the coming week.</p>",
    actions: [],
    status: "ready",
    createdAt: now - 60_000,
    awaiting: "answer",
    sentBackAt: now - 30_000,
    replies: true,
  } as never);
  db.close();
  const launched = await launchApp({ userDataDir, withMockProvider: true });
  try {
    const { page, app } = launched;
    const evidence = "/home/cr1ms0n/.config/infinitary/crewmates/3a41bb4d/evidence";
    const body = cardBody(page, TITLE);
    const waiting = body.locator('[data-thread-waiting="account"][data-thread-hold="no_headroom"]');
    await waiting.waitFor({ state: "visible", timeout: 120_000 });
    writeFileSync(join(evidence, "seeded-line.txt"), await waiting.innerText());
    await regionShot(body.locator("[data-card-thread]"), join(evidence, "thread-slow-down.png"));
    await heroShot(app, page, {
      region: body.locator("[data-card-thread]"),
      name: "a-rate-limited-model-pauses-alone",
    });
  } finally {
    await launched.close();
  }
});
