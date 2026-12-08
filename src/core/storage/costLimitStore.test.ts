import { describe, expect, it } from "vitest";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { CostLimitStore } from "./costLimitStore";
import { openInMemoryDatabase } from "./db";
import { UsageStore } from "./usageStore";

// INF-3112's plan, built by INF-3131: the limit counts a task and everything
// under it, and Settings shows how many recent tasks it would have asked about.

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 10, 8);

function ledger() {
  const db = openInMemoryDatabase();
  const tasks = new TaskService({ db });
  const usage = new UsageStore(db);
  const store = new CostLimitStore(db);
  const spend = (taskId: string, cost: number | undefined, at = NOW) =>
    usage.record({
      taskId,
      model: { provider: "anthropic", id: "claude-opus-5-5" },
      usage: { input: 120_000, output: 4_000, ...(cost !== undefined ? { cost } : {}) },
      at,
    });
  const task = (id: string, parentId?: string) =>
    seedTask(tasks, { id, title: id, status: "idle", ...(parentId ? { parentId } : {}) });
  return { db, store, spend, task };
}

describe("CostLimitStore", () => {
  it("sums a task's spend with every task under it, and counts what could not be priced", () => {
    const { db, store, spend, task } = ledger();
    task("plan");
    task("piece", "plan");
    task("review", "piece");
    task("other");
    spend("plan", 12.5);
    spend("piece", 30.25);
    spend("review", 8);
    spend("review", undefined);
    spend("other", 400);
    expect(store.familySpend("plan")).toEqual({ usd: 50.75, unpriced: 1, tokens: 496_000 });
    expect(store.familySpend("piece")).toEqual({ usd: 38.25, unpriced: 1, tokens: 372_000 });
    expect(store.familySpend("other")).toEqual({ usd: 400, unpriced: 0, tokens: 124_000 });
    db.close();
  });

  it("counts a free custom model's turns as priced at nothing, and an unknown zero as unpriced", () => {
    // INF-6581's plan: a model stated as free reads as priced at $0, so a limit counts it complete.
    const { db, store, task } = ledger();
    const usage = new UsageStore(db);
    task("free");
    const turn = (costSource?: "listed-prices") =>
      usage.record({
        taskId: "free",
        model: { provider: "fm-custom-0123456789abcdef", id: "local-model" },
        usage: { input: 9_000, output: 300, cost: 0, ...(costSource ? { costSource } : {}) },
        at: NOW,
      });
    turn("listed-prices");
    expect(store.familySpend("free")).toEqual({ usd: 0, unpriced: 0, tokens: 9_300 });
    turn();
    expect(store.familySpend("free")).toEqual({ usd: 0, unpriced: 1, tokens: 18_600 });
    db.close();
  });

  it("counts the task families of the last days that reached the limit, never the first mate", () => {
    const { db, store, spend, task } = ledger();
    task("big");
    task("big-part", "big");
    task("small");
    task("old");
    spend("big", 30, NOW - DAY);
    spend("big-part", 25, NOW - 2 * DAY);
    spend("small", 49.99, NOW - DAY);
    spend("old", 500, NOW - 40 * DAY);
    spend("firstmate", 900, NOW - DAY);
    const since = NOW - 30 * DAY;
    expect(store.recent({ usd: 50, tokens: null }, since)).toEqual({ asked: 1, tasks: 2 });
    expect(store.recent({ usd: 40, tokens: null }, since)).toEqual({ asked: 2, tasks: 2 });
    expect(store.recent({ usd: null, tokens: null }, since)).toEqual({ asked: 0, tasks: 2 });
    // A token ceiling asks about families whose dollars never reach the amount.
    expect(store.recent({ usd: null, tokens: 120_000 }, since)).toEqual({ asked: 2, tasks: 2 });
    db.close();
  });

  it("keeps task and project limits and the holds they place", () => {
    const { db, store } = ledger();
    expect(store.limitOf("task", "a")).toBeNull();
    store.setLimit("task", "a", { usd: 100 }, NOW);
    store.setLimit("project", "a", { none: true }, NOW);
    expect(store.limitOf("task", "a")).toEqual({ usd: 100 });
    expect(store.limitOf("project", "a")).toEqual({ none: true });
    store.setLimit("task", "a", null, NOW);
    expect(store.limitOf("task", "a")).toBeNull();

    store.placeHold({ taskId: "a", limitUsd: 50, spentUsd: 51.2, at: NOW });
    expect(store.hold("a")).toEqual({ taskId: "a", limitUsd: 50, spentUsd: 51.2, at: NOW });
    expect(store.clearHold("a")).toBe(true);
    expect(store.clearHold("a")).toBe(false);
    expect(store.hold("a")).toBeUndefined();
    db.close();
  });

  // Accepted session-audit finding 1: nearest explicit task answer wins, even No limit.
  it("reads answers through nested parts, with own answers and follow taking precedence", () => {
    const { db, store, task } = ledger();
    task("plan");
    task("piece", "plan");
    task("review", "piece");
    task("other");
    expect(store.taskLimit("review")).toBeUndefined();
    store.setLimit("task", "plan", { usd: 100 }, NOW);
    expect(store.taskLimit("review")).toEqual({ limit: { usd: 100 }, taskId: "plan" });
    store.setLimit("task", "piece", { none: true }, NOW);
    expect(store.taskLimit("review")).toEqual({ limit: { none: true }, taskId: "piece" });
    store.setLimit("task", "review", { usd: 50 }, NOW);
    expect(store.taskLimit("review")).toEqual({ limit: { usd: 50 }, taskId: "review" });
    store.setLimit("task", "review", null, NOW);
    expect(store.taskLimit("review")).toEqual({ limit: { none: true }, taskId: "piece" });
    store.setLimit("task", "piece", null, NOW);
    expect(store.taskLimit("review")).toEqual({ limit: { usd: 100 }, taskId: "plan" });
    expect(store.taskLimit("other")).toBeUndefined();
    expect(store.taskLimit("missing")).toBeUndefined();
    db.close();
  });

  // SCR-533: token ceiling holds and limits round-trip alongside USD limits.
  it("persists token holds and token limits without disturbing USD-only holds", () => {
    const { db, store } = ledger();
    store.setLimit("task", "t-both", { usd: 50, tokens: 40_000_000 }, NOW);
    store.setLimit("task", "t-tok", { usd: 80, tokens: 15_000_000 }, NOW);
    expect(store.limitOf("task", "t-both")).toEqual({ usd: 50, tokens: 40_000_000 });
    expect(store.limitOf("task", "t-tok")).toEqual({ usd: 80, tokens: 15_000_000 });

    store.placeHold({
      taskId: "t-tok",
      limitUsd: 50,
      spentUsd: 0,
      limitTokens: 25_000_000,
      spentTokens: 26_100_000,
      at: NOW,
    });
    expect(store.hold("t-tok")).toEqual({
      taskId: "t-tok",
      limitUsd: 50,
      spentUsd: 0,
      limitTokens: 25_000_000,
      spentTokens: 26_100_000,
      at: NOW,
    });
    db.close();
  });

  // The family token sum (SCR-533), over generated task trees: familySpend(taskId).tokens equals the sum of
  // reported input + output + cache_read + cache_write across taskId and its
  // descendants, including null categories and unpriced records, and excludes
  // unrelated tasks.
  it("sums reported tokens across arbitrary task families and excludes outside tasks (property, seed 0x533001)", () => {
    let state = 0x533001;
    const nextInt = (max: number) => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state % max;
    };
    const { db, store, task } = ledger();
    const usage = new UsageStore(db);
    for (let trial = 0; trial < 60; trial++) {
      const prefix = `t${trial}`;
      const count = 2 + nextInt(5);
      const parents = new Map<string, string | undefined>();
      const ids: string[] = [];
      for (let i = 0; i < count; i++) {
        const id = `${prefix}-${i}`;
        const parentId = i > 0 && nextInt(3) > 0 ? ids[nextInt(i)] : undefined;
        parents.set(id, parentId);
        ids.push(id);
        task(id, parentId);
      }
      const ownTokens = new Map<string, number>();
      const events = 1 + nextInt(8);
      for (let e = 0; e < events; e++) {
        const id = ids[nextInt(count)] as string;
        const input = nextInt(4) === 0 ? undefined : nextInt(500_000);
        const output = nextInt(4) === 0 ? undefined : nextInt(50_000);
        const cacheRead = nextInt(3) === 0 ? undefined : nextInt(2_000_000);
        const cacheWrite = nextInt(4) === 0 ? undefined : nextInt(300_000);
        const cost = nextInt(2) === 0 ? undefined : nextInt(100) / 10;
        usage.record({
          taskId: id,
          model: { provider: "custom", id: "unpriced-model" },
          usage: {
            ...(input !== undefined ? { input } : {}),
            ...(output !== undefined ? { output } : {}),
            ...(cacheRead !== undefined ? { cacheRead } : {}),
            ...(cacheWrite !== undefined ? { cacheWrite } : {}),
            ...(cost !== undefined ? { cost } : {}),
          },
          at: NOW + e,
        });
        ownTokens.set(
          id,
          (ownTokens.get(id) ?? 0) +
            (input ?? 0) +
            (output ?? 0) +
            (cacheRead ?? 0) +
            (cacheWrite ?? 0),
        );
      }
      const isDescendant = (node: string, root: string): boolean => {
        let cur: string | undefined = node;
        while (cur) {
          if (cur === root) return true;
          cur = parents.get(cur);
        }
        return false;
      };
      for (const root of ids) {
        let expected = 0;
        for (const id of ids) {
          if (isDescendant(id, root)) expected += ownTokens.get(id) ?? 0;
        }
        expect(store.familySpend(root).tokens).toBe(expected);
      }
    }
    db.close();
  });
});
