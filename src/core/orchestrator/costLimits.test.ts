/**
 * The per-task cost limit (INF-3112's plan, built by INF-3131;
 * docs/usage.md, "The cost limit"): a task whose spend, with everything
 * under it, reaches its limit stops at a safe point and asks on one card;
 * Allow more, No limit and Stop here each answer it, and so do the
 * captain's words. Each case drives a real CrewSupervisor through the crew
 * harness (tests/helpers/crewHarness.ts) over a real usage ledger.
 */
import {
  COST_LIMIT_DEFAULT_TOKENS,
  type CostLimit,
  DEFAULT_COST_LIMIT,
  raisedLimit,
} from "@shared/costLimit";
import { describe, expect, it } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import type { FakeSessionOptions } from "../../../tests/helpers/fakeSession";
import { heldSteerText } from "../pi/crewTools";
import { CostLimitStore } from "../storage/costLimitStore";
import { UsageStore } from "../storage/usageStore";
import { costCardId } from "./costLimits";

fakeCrewTimersEachTest();

/** A crewmate that stops at a safe point when asked, as a real session waits for its running call. */
function safelyStoppingCrewmate(options: FakeSessionOptions = {}) {
  const crewmate = fakeCrewmate(options);
  const stops: (() => void)[] = [];
  crewmate.stopSafely = () =>
    new Promise((resolve) => {
      stops.push(() => {
        resolve("stopped");
        crewmate.finishPrompt();
      });
    });
  return Object.assign(crewmate, { stops });
}

function costSetup() {
  const crewmate = safelyStoppingCrewmate({
    model: { provider: "anthropic", id: "claude-opus-5-5" },
  });
  let usage: UsageStore | undefined;
  let store: CostLimitStore | undefined;
  const h = setup(crewmate, {
    costLimits: (db) => {
      usage = new UsageStore(db);
      store = new CostLimitStore(db);
      return { store, appLimit: () => DEFAULT_COST_LIMIT };
    },
    recordUsage: (input) => usage?.record({ ...input, at: Date.now() }),
  });
  /** One model response's priced usage, as a session reports it when a tool call ends. */
  const respond = (cost: number) =>
    crewmate.emit({
      type: "tool_end",
      taskId: "",
      callId: `call-${cost}`,
      toolName: "bash",
      usage: { input: 90_000, output: 3_000, cost },
    } as Parameters<typeof crewmate.emit>[0]);
  const resumeRows = (taskId: string) =>
    h.inbox
      .allFor(taskId)
      .filter((row) => row.facts?.kind === "turn-resumed")
      .map((row) => row.facts);
  return {
    ...h,
    crewmate,
    respond,
    resumeRows,
    store: () => store as CostLimitStore,
    usage: () => usage as UsageStore,
  };
}

async function heldTask() {
  const h = costSetup();
  const { taskId } = await h.supervisor.intake.commission({
    title: "Rewrite the importer",
    intent: intentOf("rewrite the importer"),
  });
  await tick();
  h.respond(30);
  expect(h.cards().find((card) => card.id === costCardId(taskId))).toBeUndefined();
  h.respond(21.5);
  await tick();
  return { ...h, taskId };
}

describe("CostLimits", () => {
  it("stops a task that passed its limit at a safe point and asks on one card", async () => {
    const h = await heldTask();
    const card = h.cards().find((each) => each.id === costCardId(h.taskId));
    expect(card?.title).toBe("Rewrite the importer passed its $50 limit");
    expect(card?.body).toContain("spent about $51.50");
    expect(card?.body).toContain("Its crewmate stopped at a safe point");
    expect(card?.actions?.map((action) => [action.label, action.default ?? false])).toEqual([
      ["Allow $50 more", true],
      ["No limit for this task", false],
      ["Stop here", false],
    ]);
    expect(h.crewmate.stops).toHaveLength(1);
    expect(h.resumeRows(h.taskId)).toEqual([{ kind: "turn-resumed", stopped: "cost-limit" }]);
    expect(h.store().hold(h.taskId)).toMatchObject({ limitUsd: 50, spentUsd: 51.5 });
    // The running call finishes, and the turn ends paused, never failed.
    h.crewmate.stops[0]?.();
    await tick();
    expect(h.supervisor.costLimits.heldBy(h.taskId)).toBeDefined();
    h.respond(1);
    await tick();
    expect(h.cards().filter((each) => each.id === costCardId(h.taskId))).toHaveLength(1);
    await h.supervisor.disposeAll();
  });

  // INF-4165 finding 2: four messages kept behind spending-limit cards were
  // each reported as "account is not answering".
  it("answers a message kept behind the limit with the limit and its card, not the account", async () => {
    const h = await heldTask();
    h.crewmate.stops[0]?.();
    await tick();
    expect(await h.supervisor.steer.steerCrewmate(h.taskId, "and the tests")).toBe("recorded-held");
    const hold = h.supervisor.facts.laneHold(h.taskId);
    expect(hold).toMatchObject({
      kind: "cost-limit",
      holder: h.taskId,
      limitUsd: 50,
      cardId: costCardId(h.taskId),
    });
    const answer = heldSteerText(h.taskId, hold);
    expect(answer).toContain("passed its $50 cost limit");
    expect(answer).toContain(costCardId(h.taskId));
    expect(answer).not.toContain("account is not answering");
    h.supervisor.cardActions.act(costCardId(h.taskId), "allow-more");
    await tick();
    expect(h.supervisor.facts.laneHold(h.taskId)).toBeUndefined();
    await h.supervisor.disposeAll();
  });

  it("raises the task's limit to $100 on Allow $50 more and carries the turn on", async () => {
    const h = await heldTask();
    h.crewmate.stops[0]?.();
    await tick();
    const prompts = h.crewmate.promptCalls.length;
    h.supervisor.cardActions.act(costCardId(h.taskId), "allow-more");
    await tick();
    expect(h.store().limitOf("task", h.taskId)).toEqual({ usd: 100 });
    expect(h.store().hold(h.taskId)).toBeUndefined();
    expect(h.cards().find((card) => card.id === costCardId(h.taskId))).toBeUndefined();
    expect(h.crewmate.promptCalls.length).toBeGreaterThan(prompts);
    expect(h.crewmate.promptCalls.at(-1)).toContain("passed its cost limit");
    await h.supervisor.disposeAll();
  });

  it("lifts the task's limit on No limit for this task", async () => {
    const h = await heldTask();
    h.crewmate.stops[0]?.();
    await tick();
    h.supervisor.cardActions.act(costCardId(h.taskId), "no-limit");
    await tick();
    expect(h.store().limitOf("task", h.taskId)).toEqual({ none: true });
    expect(h.supervisor.costLimits.heldBy(h.taskId)).toBeUndefined();
    h.respond(200);
    await tick();
    expect(h.store().hold(h.taskId)).toBeUndefined();
    await h.supervisor.disposeAll();
  });

  it("moves the task to the backlog with its work kept on Stop here", async () => {
    const h = await heldTask();
    h.crewmate.stops[0]?.();
    await tick();
    h.supervisor.cardActions.act(costCardId(h.taskId), "stop-here");
    await tick();
    expect(h.tasks.get(h.taskId)?.backlogSince).not.toBeNull();
    expect(h.tasks.get(h.taskId)?.status).toBe("active");
    expect(h.store().hold(h.taskId)).toBeUndefined();
    expect(h.workspace.removeTaskWorktree).not.toHaveBeenCalled();
    await h.supervisor.disposeAll();
  });

  it("lets the captain's words set another amount, which lifts a hold it now clears", async () => {
    const h = await heldTask();
    h.crewmate.stops[0]?.();
    await tick();
    h.supervisor.costLimits.setTaskLimit(h.taskId, { usd: 51 });
    expect(h.store().hold(h.taskId)).toBeDefined();
    h.supervisor.costLimits.setTaskLimit(h.taskId, { usd: 75 });
    await tick();
    expect(h.store().hold(h.taskId)).toBeUndefined();
    expect(h.cards().find((card) => card.id === costCardId(h.taskId))).toBeUndefined();
    await h.supervisor.disposeAll();
  });

  // The usage ledger's request marks (docs/usage.md, "What a request was"):
  // a request Observe alone records was never an accounting record, so it
  // is no response a cost limit is met at.
  it("checks no limit for a request only Observe records, and checks at the next priced response", async () => {
    const h = costSetup();
    const { taskId } = await h.supervisor.intake.commission({
      title: "Rewrite the importer",
      intent: intentOf("rewrite the importer"),
    });
    await tick();
    // Spend over the limit that no response has met yet.
    h.usage().record({ taskId, at: Date.now(), usage: { input: 1, output: 1, cost: 51 } });
    h.crewmate.emit({
      type: "turn_end",
      taskId: "",
      observed: { request: { kind: "turn" } },
    } as Parameters<typeof h.crewmate.emit>[0]);
    await tick();
    expect(h.store().hold(taskId)).toBeUndefined();
    expect(
      h
        .usage()
        .requestsOf(taskId, 1)
        ?.kinds.map(({ kind }) => kind),
    ).toEqual(["turn", "unmarked"]);
    h.respond(1);
    await tick();
    expect(h.store().hold(taskId)).toMatchObject({ limitUsd: 50, spentUsd: 52 });
    await h.supervisor.disposeAll();
  });

  it("counts a part's spend against the task it sits under", async () => {
    const h = costSetup();
    const { taskId } = await h.supervisor.intake.commission({
      title: "Ship the importer",
      intent: intentOf("ship the importer"),
    });
    await tick();
    h.tasks.create({
      id: "part-1",
      kind: "work",
      title: "Importer tests",
      prompt: "",
      repoId: null,
      parentId: taskId,
      status: "open",
      actor: "host",
    });
    h.respond(40);
    h.usage().record({
      taskId: "part-1",
      usage: { input: 10_000, output: 900, cost: 12 },
      at: Date.now(),
    });
    h.supervisor.costLimits.recorded("part-1");
    await tick();
    expect(h.store().hold(taskId)).toMatchObject({ spentUsd: 52 });
    expect(h.supervisor.costLimits.heldBy("part-1")?.taskId).toBe(taskId);
    await h.supervisor.disposeAll();
  });

  // Accepted session-audit finding 1: one spending answer covers the task's parts.
  it.each(["allow-more", "no-limit"] as const)(
    "applies the parent's %s answer to a part instead of asking twice",
    async (answer) => {
      const h = costSetup();
      h.tasks.create({
        id: "plan",
        kind: "work",
        title: "Ship the importer",
        prompt: "",
        repoId: null,
        status: "open",
        actor: "host",
      });
      const part = h.tasks.create({
        id: "part",
        kind: "work",
        title: "Importer tests",
        prompt: "",
        repoId: null,
        parentId: "plan",
        status: "open",
        actor: "host",
      });
      h.usage().record({
        taskId: "part",
        usage: { input: 90_000, output: 3_000, cost: 51.42 },
        at: Date.now(),
      });
      h.supervisor.costLimits.recorded("part");
      await tick();
      const card = h.cards().find((each) => each.id === costCardId("plan"));
      expect(card?.body).toContain("Work under this task stops at a safe point");
      expect(card?.body).not.toContain("Its crewmate stopped");
      expect(h.store().hold("plan")).toBeDefined();
      h.supervisor.cardActions.act(costCardId("plan"), answer);
      await tick();
      h.supervisor.costLimits.recorded("part");
      expect(h.supervisor.costLimits.limitFor(part)?.limit).toEqual(
        answer === "allow-more" ? { usd: 100 } : { none: true },
      );
      expect(h.store().hold("plan")).toBeUndefined();
      expect(h.store().hold("part")).toBeUndefined();
      expect(h.cards().filter((each) => each.id.startsWith("card-cost-"))).toHaveLength(0);
      if (answer === "allow-more") {
        h.usage().record({
          taskId: "part",
          usage: { input: 90_000, output: 3_000, cost: 51.42 },
          at: Date.now(),
        });
        h.supervisor.costLimits.recorded("part");
        expect(h.store().hold("plan")?.limitUsd).toBe(100);
        expect(h.store().hold("part")).toBeUndefined();
      }
      await h.supervisor.disposeAll();
    },
  );

  it("releases a part's existing hold when the nearest answer above it now clears it", async () => {
    const h = costSetup();
    h.tasks.create({
      id: "plan",
      kind: "work",
      title: "Ship the importer",
      prompt: "",
      repoId: null,
      status: "open",
      actor: "host",
    });
    const part = h.tasks.create({
      id: "part",
      kind: "work",
      title: "Importer tests",
      prompt: "",
      repoId: null,
      parentId: "plan",
      status: "open",
      actor: "host",
    });
    h.supervisor.costLimits.setTaskLimit("plan", { none: true });
    h.supervisor.costLimits.setTaskLimit("part", { usd: 50 });
    h.usage().record({
      taskId: "part",
      usage: { input: 90_000, output: 3_000, cost: 51.42 },
      at: Date.now(),
    });
    h.supervisor.costLimits.recorded("part");
    expect(h.store().hold("part")).toBeDefined();
    // A part's explicit answer still wins over a changed parent's answer.
    h.supervisor.costLimits.setTaskLimit("plan", { usd: 100 });
    expect(h.store().hold("part")).toBeDefined();
    h.supervisor.costLimits.setTaskLimit("part", null);
    await tick();
    expect(h.store().hold("part")).toBeUndefined();
    expect(h.supervisor.costLimits.limitFor(part)?.limit).toEqual({ usd: 100 });
    await h.supervisor.disposeAll();
  });

  it("falls back to project then app only when no task above has answered", async () => {
    const h = costSetup();
    const plan = h.tasks.create({
      id: "plan",
      kind: "work",
      title: "Ship the importer",
      prompt: "",
      repoId: "repo-fm",
      status: "open",
      actor: "host",
    });
    const part = h.tasks.create({
      id: "part",
      kind: "work",
      title: "Importer tests",
      prompt: "",
      repoId: "repo-fm",
      parentId: plan.id,
      status: "open",
      actor: "host",
    });
    expect(h.supervisor.costLimits.limitFor(part)).toEqual({
      limit: DEFAULT_COST_LIMIT,
      source: "app",
    });
    h.store().setLimit("project", "repo-fm", { usd: 75 }, Date.now());
    expect(h.supervisor.costLimits.limitFor(part)).toEqual({
      limit: { usd: 75 },
      source: "project",
    });
    h.supervisor.costLimits.setTaskLimit(plan.id, { none: true });
    expect(h.supervisor.costLimits.limitFor(part)).toEqual({
      limit: { none: true },
      source: "task",
    });
    h.supervisor.costLimits.setTaskLimit(plan.id, null);
    expect(h.supervisor.costLimits.limitFor(part)).toEqual({
      limit: { usd: 75 },
      source: "project",
    });
    await h.supervisor.disposeAll();
  });

  it("takes down an old inherited-default hold after an answer above it", async () => {
    const h = costSetup();
    const plan = h.tasks.create({
      id: "plan",
      kind: "work",
      title: "Ship the importer",
      prompt: "",
      repoId: null,
      status: "open",
      actor: "host",
    });
    const part = h.tasks.create({
      id: "part",
      kind: "work",
      title: "Importer tests",
      prompt: "",
      repoId: null,
      parentId: plan.id,
      status: "open",
      actor: "host",
    });
    // A saved hold from before the parent answered: it used the old app default.
    h.store().placeHold({ taskId: part.id, limitUsd: 50, spentUsd: 51.42, at: Date.now() });
    h.usage().record({
      taskId: part.id,
      usage: { input: 90_000, output: 3_000, cost: 51.42 },
      at: Date.now(),
    });
    h.supervisor.costLimits.setTaskLimit(plan.id, { usd: 100 });
    await tick();
    expect(h.supervisor.costLimits.heldBy(part.id)).toBeUndefined();
    expect(h.supervisor.costLimits.limitFor(part)?.limit).toEqual({ usd: 100 });
    await h.supervisor.disposeAll();
  });

  // SCR-533: unpriced ($0) custom/subscription/local models cannot bypass task-cost-limit.
  it("stops an unpriced task that passes the default 25M token ceiling and reuses the hold card", async () => {
    const h = costSetup();
    const { taskId } = await h.supervisor.intake.commission({
      title: "Audit unpriced session",
      intent: intentOf("audit unpriced session"),
    });
    await tick();
    const emitUnpriced = (cacheRead: number, input = 10_000, output = 1_000) =>
      h.crewmate.emit({
        type: "tool_end",
        taskId: "",
        callId: `unpriced-${cacheRead}`,
        toolName: "bash",
        usage: { input, output, cacheRead },
      } as Parameters<typeof h.crewmate.emit>[0]);

    emitUnpriced(12_000_000);
    await tick();
    expect(h.store().hold(taskId)).toBeUndefined();
    expect(h.cards().find((card) => card.id === costCardId(taskId))).toBeUndefined();

    emitUnpriced(13_500_000);
    await tick();
    const card = h.cards().find((each) => each.id === costCardId(taskId));
    expect(card?.title).toBe("Audit unpriced session passed its 25M-token limit");
    expect(card?.body).toContain("spent about 25.5M tokens");
    expect(card?.body).toContain("2 responses could not be priced and add nothing to the dollars");
    expect(card?.actions?.map((action) => [action.label, action.default ?? false])).toEqual([
      ["Allow 25M tokens more", true],
      ["No limit for this task", false],
      ["Stop here", false],
    ]);
    expect(h.crewmate.stops).toHaveLength(1);
    expect(h.resumeRows(taskId)).toEqual([{ kind: "turn-resumed", stopped: "cost-limit" }]);
    expect(h.store().hold(taskId)).toMatchObject({
      limitUsd: 50,
      spentUsd: 0,
      limitTokens: COST_LIMIT_DEFAULT_TOKENS,
      spentTokens: 25_522_000,
    });
    h.crewmate.stops[0]?.();
    await tick();

    // Steering while held reports the token limit and card id, never $0 or account-not-answering.
    expect(await h.supervisor.steer.steerCrewmate(taskId, "keep going")).toBe("recorded-held");
    const hold = h.supervisor.facts.laneHold(taskId);
    expect(hold).toMatchObject({
      kind: "cost-limit",
      holder: taskId,
      limitTokens: COST_LIMIT_DEFAULT_TOKENS,
      cardId: costCardId(taskId),
    });
    const answer = heldSteerText(taskId, hold);
    expect(answer).toContain("passed its 25M-token limit");
    expect(answer).toContain(costCardId(taskId));
    expect(answer).not.toContain("$0");

    // Additional unpriced responses while held do not duplicate the card.
    emitUnpriced(1_000_000);
    await tick();
    expect(h.cards().filter((each) => each.id === costCardId(taskId))).toHaveLength(1);
    await h.supervisor.disposeAll();
  });

  it("handles Allow more, No limit, Stop here, and setTaskLimit on token-held tasks", async () => {
    // 1. Allow more raises the token limit by one step while preserving the USD limit.
    {
      const h = costSetup();
      const { taskId } = await h.supervisor.intake.commission({
        title: "Allow more tokens",
        intent: intentOf("allow more tokens"),
      });
      await tick();
      h.usage().record({
        taskId,
        usage: { input: 100_000, output: 10_000, cacheRead: 26_000_000 },
        at: Date.now(),
      });
      h.supervisor.costLimits.recorded(taskId);
      await tick();
      h.crewmate.stops[0]?.();
      await tick();
      const prompts = h.crewmate.promptCalls.length;
      h.supervisor.cardActions.act(costCardId(taskId), "allow-more");
      await tick();
      expect(h.store().limitOf("task", taskId)).toEqual({ usd: 50, tokens: 50_000_000 });
      expect(h.store().hold(taskId)).toBeUndefined();
      expect(h.cards().find((card) => card.id === costCardId(taskId))).toBeUndefined();
      expect(h.crewmate.promptCalls.length).toBeGreaterThan(prompts);

      // Crossing the new 50M ceiling holds again at 50M.
      h.usage().record({
        taskId,
        usage: { input: 100_000, output: 10_000, cacheRead: 25_000_000 },
        at: Date.now(),
      });
      h.supervisor.costLimits.recorded(taskId);
      await tick();
      expect(h.store().hold(taskId)).toMatchObject({ limitTokens: 50_000_000 });
      await h.supervisor.disposeAll();
    }

    // 2. No limit sets { none: true } and lifts both USD and token limits.
    {
      const h = costSetup();
      const { taskId } = await h.supervisor.intake.commission({
        title: "Lift token limit",
        intent: intentOf("lift token limit"),
      });
      await tick();
      h.usage().record({
        taskId,
        usage: { cacheRead: 26_000_000 },
        at: Date.now(),
      });
      h.supervisor.costLimits.recorded(taskId);
      await tick();
      h.crewmate.stops[0]?.();
      await tick();
      h.supervisor.cardActions.act(costCardId(taskId), "no-limit");
      await tick();
      expect(h.store().limitOf("task", taskId)).toEqual({ none: true });
      expect(h.store().hold(taskId)).toBeUndefined();
      h.usage().record({
        taskId,
        usage: { cacheRead: 100_000_000 },
        at: Date.now(),
      });
      h.supervisor.costLimits.recorded(taskId);
      expect(h.store().hold(taskId)).toBeUndefined();
      await h.supervisor.disposeAll();
    }

    // 3. Stop here clears the hold and moves active work to backlog with worktree kept.
    {
      const h = costSetup();
      const { taskId } = await h.supervisor.intake.commission({
        title: "Stop at token limit",
        intent: intentOf("stop at token limit"),
      });
      await tick();
      h.usage().record({
        taskId,
        usage: { cacheRead: 26_000_000 },
        at: Date.now(),
      });
      h.supervisor.costLimits.recorded(taskId);
      await tick();
      h.crewmate.stops[0]?.();
      await tick();
      h.supervisor.cardActions.act(costCardId(taskId), "stop-here");
      await tick();
      expect(h.tasks.get(taskId)?.backlogSince).not.toBeNull();
      expect(h.store().hold(taskId)).toBeUndefined();
      expect(h.workspace.removeTaskWorktree).not.toHaveBeenCalled();
      await h.supervisor.disposeAll();
    }

    // 4. setTaskLimit keeps hold if new token limit is still <= spend, lifts when above.
    {
      const h = costSetup();
      const { taskId } = await h.supervisor.intake.commission({
        title: "Adjust token limit",
        intent: intentOf("adjust token limit"),
      });
      await tick();
      h.usage().record({
        taskId,
        usage: { cacheRead: 26_000_000 },
        at: Date.now(),
      });
      h.supervisor.costLimits.recorded(taskId);
      await tick();
      h.crewmate.stops[0]?.();
      await tick();
      h.supervisor.costLimits.setTaskLimit(taskId, { usd: 50, tokens: 26_000_000 });
      expect(h.store().hold(taskId)).toBeDefined();
      h.supervisor.costLimits.setTaskLimit(taskId, { usd: 50, tokens: 30_000_000 });
      await tick();
      expect(h.store().hold(taskId)).toBeUndefined();
      await h.supervisor.disposeAll();
    }
  });

  // The hold rule (SCR-533), over generated inputs:
  // Rule 1: For any open task with an active limit (no override), recorded() holds iff
  //         spent.usd >= limitUsd or spent.tokens >= limitTokens, and never holds for { none: true }.
  // Rule 2: For any positive limit, positive step, and non-negative spent, raisedLimit(limit, step, spent)
  //         is strictly greater than limit and spent and equals limit + k * step (k >= 1).
  it("enforces USD and token ceilings and raisedLimit progress across generated cases (property, seed 0x533002)", async () => {
    let state = 0x533002;
    const nextInt = (max: number) => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state % max;
    };

    // Rule 2 across 500 cases (including exact step multiples so <= vs < is always exercised).
    for (let i = 0; i < 500; i++) {
      const limit = 1 + nextInt(100_000_000);
      const step = 1 + nextInt(50_000_000);
      const spent = i % 5 === 0 ? limit + step * (1 + nextInt(4)) : nextInt(300_000_000);
      const next = raisedLimit(limit, step, spent);
      expect(next).toBeGreaterThan(limit);
      expect(next).toBeGreaterThan(spent);
      expect((next - limit) % step).toBe(0);
      expect((next - limit) / step).toBeGreaterThanOrEqual(1);
    }

    // Rule 1 across 80 tasks with varied limits and priced/unpriced spend.
    const h = costSetup();
    for (let i = 0; i < 80; i++) {
      const id = `fv-${i}`;
      h.tasks.create({
        id,
        kind: "work",
        title: `Task ${i}`,
        prompt: "",
        repoId: null,
        status: "open",
        actor: "host",
      });
      const mode = nextInt(4);
      const limUsd = 10 + nextInt(90);
      const limTok = 1_000_000 + nextInt(40_000_000);
      const limit: CostLimit =
        mode === 0
          ? { none: true }
          : mode === 1
            ? { usd: limUsd }
            : mode === 2
              ? { usd: limUsd, tokens: limTok }
              : { usd: limUsd };
      h.store().setLimit("task", id, limit, Date.now());

      const spentUsd = nextInt(120);
      const spentTokens = nextInt(50_000_000);
      h.usage().record({
        taskId: id,
        usage: {
          cacheRead: spentTokens,
          ...(spentUsd > 0 ? { cost: spentUsd } : {}),
        },
        at: Date.now(),
      });
      h.supervisor.costLimits.recorded(id);

      const expectedUsd = "usd" in limit ? limit.usd : null;
      const expectedTok = "none" in limit ? null : (limit.tokens ?? COST_LIMIT_DEFAULT_TOKENS);
      const shouldHold =
        (expectedUsd !== null && spentUsd >= expectedUsd) ||
        (expectedTok !== null && spentTokens >= expectedTok);
      const hold = h.store().hold(id);
      expect(Boolean(hold)).toBe(shouldHold);
      if (hold && expectedUsd !== null && spentUsd >= expectedUsd) {
        expect(hold.limitTokens).toBeUndefined();
      } else if (hold) {
        expect(hold.limitTokens).toBe(expectedTok);
        expect(hold.spentTokens).toBe(spentTokens);
      }
    }
    await h.supervisor.disposeAll();
  });
});
