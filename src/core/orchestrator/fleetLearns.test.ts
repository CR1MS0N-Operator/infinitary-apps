import {
  FLEET_MINING_DAILY_CAP,
  FLEET_MINING_DELAY_MS,
  FLEET_MINING_FILINGS_CAP,
  FLEET_MINING_TITLE_PREFIX,
} from "@shared/fleetLearns";
import { describe, expect, it } from "vitest";
import type { AppDatabase } from "../storage/db";
import { openInMemoryDatabase } from "../storage/db";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { FleetLearns, minable, miningGoal, miningTaskId } from "./fleetLearns";

/**
 * The fleet learns (docs/fleet-learns.md): a close past the delay queues
 * once, a sweep files one bounded mining batch, a mining task never mines
 * itself, the daily cap holds a burst cheap, and a dropped close teaches
 * nothing. Every case runs over the real task writer and the real
 * migrations' ledger.
 */

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

function setup(opts?: { watched?: boolean }) {
  const db: AppDatabase = openInMemoryDatabase();
  let now = 200 * DAY;
  const tasks = new TaskService({ db, now: () => now, strict: true });
  const service = new FleetLearns({
    db,
    tasks,
    watched: () => opts?.watched !== false,
    now: () => now,
  });
  return {
    db,
    tasks,
    service,
    pass: (ms: number) => {
      now += ms;
    },
    /** A task closed now with the given close reason, through the one writer. */
    closed: (
      id: string,
      input?: { title?: string; reason?: "finished" | "discarded" | "cancelled" },
    ) => {
      seedTask(tasks, { id, title: input?.title ?? `work on ${id}`, status: "completed" });
      tasks.close(id, {
        status: input?.reason === "discarded" || input?.reason === "cancelled" ? "dropped" : "done",
        reason: input?.reason ?? "finished",
        actor: "host",
      });
      return id;
    },
  };
}

describe("the fleet-learns mining ledger", () => {
  it("queues a close past the delay once, and never a recent one", () => {
    const { service, closed, pass } = setup();
    closed("aaaa1111");
    service.discover();
    expect(service.state("aaaa1111")).toBeUndefined();
    pass(FLEET_MINING_DELAY_MS + 1);
    service.discover();
    expect(service.state("aaaa1111")?.queued_at).toBeTypeOf("number");
    const queued = service.state("aaaa1111")?.queued_at;
    service.discover();
    expect(service.state("aaaa1111")?.queued_at).toBe(queued);
    expect(service.state("aaaa1111")?.mining_task_id).toBeNull();
  });

  it("queues nothing while no runbook asks for the wake", () => {
    const { service, closed, pass } = setup({ watched: false });
    closed("aaaa1111");
    pass(FLEET_MINING_DELAY_MS + DAY);
    service.discover();
    expect(service.state("aaaa1111")).toBeUndefined();
  });

  it("files one mining task for a batch of closes, naming each", () => {
    const { service, tasks, closed, pass } = setup();
    closed("aaaa1111", { title: "fix the login timeout" });
    closed("bbbb2222", { title: "add the usage page" });
    pass(FLEET_MINING_DELAY_MS + 1);
    service.discover();
    service.sweep();
    const first = service.state("aaaa1111");
    const second = service.state("bbbb2222");
    expect(first?.mining_task_id).toBeTruthy();
    expect(first?.mining_task_id).toBe(second?.mining_task_id);
    const mining = tasks.get(first?.mining_task_id ?? "");
    expect(mining).toBeDefined();
    expect(mining?.shape?.internal_step).toBe(true);
    expect(mining?.shape?.kind).toBe("retrieval");
    expect(mining?.goal).toContain("fix the login timeout");
    expect(mining?.goal).toContain("add the usage page");
    expect(mining?.startPolicy).toBe("when-ready");
    // A second sweep files nothing again for the same closes.
    service.sweep();
    expect(service.state("aaaa1111")?.mining_task_id).toBe(first?.mining_task_id);
  });

  it("binds a retry to the mining task a crash already filed, filing nothing twice", () => {
    // Intent: the cost-bounded scenario's adverse case - a restart between
    // filing and binding never files the same mining task twice, because its
    // id derives from the batch alone.
    const { db, service, tasks, closed, pass } = setup();
    closed("aaaa1111", { title: "fix the login timeout" });
    pass(FLEET_MINING_DELAY_MS + 1);
    service.discover();
    service.sweep();
    const filedId = service.state("aaaa1111")?.mining_task_id;
    expect(filedId).toBeTruthy();
    // The crash window: the filing happened, its ledger binding never did.
    // i18n-exempt: SQL, never shown
    db.prepare(
      "UPDATE fleet_learns_mined SET mining_task_id = NULL, filed_at = NULL WHERE task_id = ?",
    ).run("aaaa1111");
    pass(5 * 60 * 1000);
    service.sweep();
    expect(service.state("aaaa1111")?.mining_task_id).toBe(filedId);
    // And exactly one mining task exists in the record, not a second filing.
    const mining = tasks.list().filter((row) => row.title.startsWith(FLEET_MINING_TITLE_PREFIX));
    expect(mining).toHaveLength(1);
  });

  it("never mines a mining task itself or a discarded close", () => {
    const { service, closed, pass } = setup();
    closed("aaaa1111");
    closed("cccc3333", { title: `${FLEET_MINING_TITLE_PREFIX}"fix the login timeout" taught` });
    closed("dddd4444", { reason: "discarded" });
    pass(FLEET_MINING_DELAY_MS + 1);
    service.discover();
    expect(service.state("cccc3333")).toBeUndefined();
    expect(service.state("dddd4444")).toBeUndefined();
    expect(service.state("aaaa1111")).toBeDefined();
  });

  it("files a new mining task for closes whose mining task failed", () => {
    // Intent: the captain's choice on review INA2-16 - a mining task that
    // closes without mining returns its closes for another attempt, so a
    // provider failure does not silently drop them forever.
    const { service, tasks, closed, pass } = setup();
    closed("aaaa1111", { title: "fix the login timeout" });
    pass(FLEET_MINING_DELAY_MS + 1);
    service.discover();
    service.sweep();
    const failedId = service.state("aaaa1111")?.mining_task_id ?? "";
    expect(failedId).toBeTruthy();
    tasks.close(failedId, { status: "dropped", reason: "failed", actor: "host" });
    pass(5 * 60 * 1000);
    service.sweep();
    const retried = service.state("aaaa1111");
    expect(retried?.mined_at).toBeNull();
    expect(retried?.mining_task_id).toBeTruthy();
    expect(retried?.mining_task_id).not.toBe(failedId);
    expect(retried?.attempts).toBe(1);
    const second = tasks.get(retried?.mining_task_id ?? "");
    expect(second?.closedAt).toBeNull();
    expect(second?.goal).toContain("fix the login timeout");
  });

  it("keeps the day's slot when a mining task fails and its closes refile", () => {
    // Intent: the retry scenario's cost leg - a requeue does not free the slot
    // a failed mining task used, so fast failures cannot file more than the
    // daily cap in one day.
    const { service, tasks, closed, pass } = setup();
    for (let index = 0; index < (FLEET_MINING_DAILY_CAP + 2) * 8; index += 1)
      closed(`task${String(index).padStart(4, "0")}`);
    pass(FLEET_MINING_DELAY_MS + 1);
    service.discover();
    for (let sweep = 0; sweep < 60; sweep += 1) {
      service.sweep();
      // Every mining task filed so far fails at once, so its closes refile.
      for (const task of tasks.list()) {
        if (task.title.startsWith(FLEET_MINING_TITLE_PREFIX) && task.closedAt === null)
          tasks.close(task.id, { status: "dropped", reason: "failed", actor: "host" });
      }
      pass(5 * 60 * 1000);
    }
    const filed = tasks.list().filter((row) => row.title.startsWith(FLEET_MINING_TITLE_PREFIX));
    expect(filed).toHaveLength(FLEET_MINING_DAILY_CAP);
  });

  it("stops filing a close past its third filing, leaving it visible in the ledger", () => {
    // Intent: the failed-mining retry is bounded - a failure that lasts does
    // not file mining tasks for one close forever.
    const { service, tasks, closed, pass } = setup();
    closed("aaaa1111");
    pass(FLEET_MINING_DELAY_MS + 1);
    service.discover();
    for (let attempt = 0; attempt < FLEET_MINING_FILINGS_CAP; attempt += 1) {
      service.sweep();
      const filed = service.state("aaaa1111")?.mining_task_id ?? "";
      expect(filed).toBeTruthy();
      tasks.close(filed, { status: "dropped", reason: "failed", actor: "host" });
      pass(5 * 60 * 1000);
    }
    service.sweep();
    service.sweep();
    const state = service.state("aaaa1111");
    expect(state?.mined_at).toBeNull();
    expect(state?.filed_at).toBeNull();
    expect(state?.attempts).toBe(FLEET_MINING_FILINGS_CAP);
    const filed = tasks.list().filter((row) => row.title.startsWith(FLEET_MINING_TITLE_PREFIX));
    expect(filed).toHaveLength(FLEET_MINING_FILINGS_CAP);
  });

  it("stamps a close mined when its mining task finishes, retrying nothing", () => {
    const { service, tasks, closed, pass } = setup();
    closed("aaaa1111");
    pass(FLEET_MINING_DELAY_MS + 1);
    service.discover();
    service.sweep();
    const minedId = service.state("aaaa1111")?.mining_task_id ?? "";
    tasks.close(minedId, { status: "done", reason: "finished", actor: "host" });
    pass(5 * 60 * 1000);
    service.sweep();
    const mined = service.state("aaaa1111");
    expect(mined?.mined_at).toBeTypeOf("number");
    expect(mined?.mining_task_id).toBe(minedId);
    expect(mined?.attempts).toBe(0);
  });

  it("files at most the daily cap in one day", () => {
    // Intent: the cost-bounded scenario - a burst of closes is held cheap by
    // the daily cap. Enough closes seed more than the cap's worth of batches
    // (one batch is at most eight rows), so filing without cap enforcement
    // would run past the cap and fail this test.
    const { db, service, closed, pass } = setup();
    for (let index = 0; index < (FLEET_MINING_DAILY_CAP + 2) * 8; index += 1)
      closed(`task${String(index).padStart(4, "0")}`);
    pass(FLEET_MINING_DELAY_MS + 1);
    service.discover();
    for (let sweep = 0; sweep < 40; sweep += 1) {
      service.sweep();
      pass(5 * 60 * 1000);
    }
    const rows = db
      .prepare(
        "SELECT COUNT(DISTINCT mining_task_id) AS n FROM fleet_learns_mined WHERE filed_at IS NOT NULL",
      )
      .get() as { n: number };
    expect(rows.n).toBe(FLEET_MINING_DAILY_CAP);
    // Closes past the cap stay pending in the ledger: filings stop at the
    // cap rather than spilling into extra mining tasks the same day.
    const pending = db
      .prepare("SELECT COUNT(*) AS n FROM fleet_learns_mined WHERE filed_at IS NULL")
      .get() as { n: number };
    expect(pending.n).toBeGreaterThan(0);
  });
});

describe("minable and the mining brief", () => {
  it("reads close reasons from typed facts alone", () => {
    expect(minable({ closedReason: "finished", title: "a task", shape: null })).toBe(true);
    expect(minable({ closedReason: "merged", title: "a task", shape: null })).toBe(true);
    expect(minable({ closedReason: "discarded", title: "a task", shape: null })).toBe(false);
    expect(minable({ closedReason: "cancelled", title: "a task", shape: null })).toBe(false);
    expect(minable({ closedReason: null, title: "a task", shape: null })).toBe(false);
    expect(
      minable({ closedReason: "finished", title: `${FLEET_MINING_TITLE_PREFIX}x`, shape: null }),
    ).toBe(false);
  });

  it("names each task in the goal and keeps the mining task id deterministic", () => {
    const goal = miningGoal([
      { key: "INF-1", title: "one" },
      { key: "INF-2", title: "two" },
    ]);
    expect(goal).toContain('INF-1 "one"');
    expect(goal).toContain('INF-2 "two"');
    expect(miningTaskId(["a", "b"])).toBe(miningTaskId(["b", "a"]));
    expect(miningTaskId(["a", "b"])).not.toBe(miningTaskId(["a", "c"]));
    // A retry after a failed mining task files a task of its own.
    expect(miningTaskId(["a", "b"], 1)).not.toBe(miningTaskId(["a", "b"]));
  });
});
