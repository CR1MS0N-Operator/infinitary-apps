import { type Card, cardWord } from "@shared/cards";
import {
  type CostLimit,
  type CostLimitSource,
  costHoldTitle,
  effectiveCostLimit,
  formatUsd,
  limitTokens,
  limitUsd,
  limitWords,
  raisedLimit,
  tokenNoun,
  tokenWords,
} from "@shared/costLimit";
import { overridePasses } from "@shared/holds";
import type { CostHold, CostLimitStore, FamilySpend } from "../storage/costLimitStore";
import type { TaskRecord } from "../storage/taskRecords";
import { TaskService } from "../tasks/taskService";
import type { InterruptSource, TaskRuntime } from "./crewRuntime";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";
import { HOST_CARD_PRIORITY } from "./hostCards";

export function costCardId(taskId: string): string {
  return `card-cost-${taskId}`;
}

export type CostLimitFacts = {
  store: CostLimitStore;
  /** The app's own limit, from Settings → Intelligence. */
  appLimit(): CostLimit;
};

/** The captain's answer on a hold's card. */
export type CostAnswer = "allow" | "lift" | "stop";

/** What the cost limits reach of the supervisor beyond its options. */
export type CostLimitsHost = {
  now(): number;
  runtimes(): Iterable<TaskRuntime>;
  /** Put the host's card on the stack, or revise it under its id. */
  raiseCard(card: Card): void;
  /** Take a card down unanswered. */
  takeDown(cardId: string, resolution: string): void;
  /** Deliver what is due on a task's lane now. */
  sweepTaskLane(taskId: string, now: number): Promise<void>;
  /** Run the ready sweep now, so held starts go. */
  sweepGates(now: number): Promise<void>;
  /** A started task goes back to the backlog with its work kept (`HostOps.moveToBacklog`). */
  moveToBacklog(taskId: string, source: InterruptSource): { ok: boolean; text: string };
};

/**
 * The per-task cost limit (docs/usage.md, "The cost limit"; INF-3112's
 * plan). Each recorded response checks the task and every task above it:
 * the outermost one whose family - it and everything under it - has spent
 * its limit is held (the `cost-limit` soft hold). Its crewmates stop at a
 * safe point, nothing new starts on its family's lanes, and one host card
 * asks the captain: Allow more, No limit for this task, or Stop here. The
 * captain's words, declared as an override, pass it too.
 */
/** Which ceiling stopped a task: the estimated dollars or the reported tokens. */
type Ceiling = "usd" | "tokens";

export class CostLimits {
  constructor(
    private readonly options: Pick<CrewSupervisorOptions, "tasks" | "inbox" | "repos"> & {
      costLimits?: CostLimitFacts;
    },
    private readonly host: CostLimitsHost,
  ) {}

  limitFor(record: TaskRecord): { limit: CostLimit; source: CostLimitSource } | undefined {
    const facts = this.options.costLimits;
    if (!facts) return undefined;
    return effectiveCostLimit({
      task: facts.store.taskLimit(record.id)?.limit,
      project: record.repoId ? facts.store.limitOf("project", record.repoId) : null,
      app: facts.appLimit(),
    });
  }

  /**
   * The hold that stands over a task: its own, or one on a task above it,
   * whose family it belongs to. Read by `CrewFacts.laneHeld`, so nothing
   * new starts on a held family's lanes.
   */
  heldBy(taskId: string): CostHold | undefined {
    const store = this.options.costLimits?.store;
    if (!store) return undefined;
    for (const record of this.chain(taskId)) {
      // A closed task holds nothing: its parts carry on under their own limits.
      const hold = TaskService.isClosed(record) ? undefined : store.hold(record.id);
      if (hold) return hold;
    }
    return undefined;
  }

  /**
   * A response was recorded for this task: the outermost task above it, or
   * itself, whose family reached its limit is held, unless a hold already
   * stands over it. A turn running in a held family stops at a safe point.
   */
  recorded(taskId: string): void {
    const facts = this.options.costLimits;
    if (!facts) return;
    const chain = this.chain(taskId);
    const standing = this.heldBy(taskId);
    if (standing) {
      this.stopFamily(standing.taskId);
      return;
    }
    for (const record of [...chain].reverse()) {
      if (TaskService.isClosed(record)) continue;
      const limit = this.limitFor(record);
      if (!limit) continue;
      const usd = limitUsd(limit.limit);
      const tokens = limitTokens(limit.limit);
      if (usd === null && tokens === null) continue;
      if (overridePasses(record.delivery, "cost-limit", record.delivery?.headSha)) continue;
      const spent = facts.store.familySpend(record.id);
      if (usd !== null && spent.usd >= usd) {
        this.hold(record, "usd", usd, spent);
        return;
      }
      if (tokens !== null && spent.tokens >= tokens) {
        this.hold(record, "tokens", tokens, spent);
        return;
      }
    }
  }

  private hold(record: TaskRecord, ceiling: Ceiling, limit: number, spent: FamilySpend): void {
    const store = this.options.costLimits?.store;
    if (!store) return;
    const now = this.host.now();
    const words = ceiling === "tokens" ? tokenWords : formatUsd;
    const reached = ceiling === "tokens" ? spent.tokens : spent.usd;
    // A token hold keeps the dollars beside it for the record and the rail.
    const usdLimit =
      ceiling === "usd" ? limit : (limitUsd(this.limitFor(record)?.limit ?? { none: true }) ?? 0);
    store.placeHold({
      taskId: record.id,
      limitUsd: usdLimit,
      spentUsd: spent.usd,
      ...(ceiling === "tokens" ? { limitTokens: limit, spentTokens: spent.tokens } : {}),
      at: now,
    });
    this.options.tasks.note(
      record.id,
      `passed its ${words(limit)} limit at about ${words(reached)}: its crew stopped at a safe point and waits for your answer`,
      {
        news: true,
        feed: true,
        data: { costHold: this.holdFacts(record.id) },
      },
    );
    this.stopFamily(record.id);
    const card = this.card(record, ceiling, limit, reached, spent.unpriced, now);
    this.host.raiseCard(card);
    this.options.tasks.capture.recordCardRaised(record.id, {
      cardId: card.id,
      kind: cardWord(card),
      title: card.title,
      actor: "host",
    });
  }

  /** What the task's note and steer carry about the hold standing on it. */
  private holdFacts(taskId: string): Record<string, number | undefined> {
    const hold = this.options.costLimits?.store.hold(taskId);
    return {
      limitUsd: hold?.limitUsd,
      spentUsd: hold?.spentUsd,
      limitTokens: hold?.limitTokens,
      spentTokens: hold?.spentTokens,
    };
  }

  /**
   * The step Allow more raises a limit by: the ceiling the task would follow
   * without its own, in the dimension that stopped it.
   */
  private step(record: TaskRecord, limit: number, ceiling: Ceiling = "usd"): number {
    const facts = this.options.costLimits;
    if (!facts) return limit;
    const inherited = effectiveCostLimit({
      task: record.parentId ? facts.store.taskLimit(record.parentId)?.limit : null,
      project: record.repoId ? facts.store.limitOf("project", record.repoId) : null,
      app: facts.appLimit(),
    }).limit;
    return (ceiling === "tokens" ? limitTokens(inherited) : limitUsd(inherited)) ?? limit;
  }

  /**
   * The card a hold raises. It names the ceiling that stopped the task, in
   * dollars or in tokens, and offers the same three answers either way.
   */
  private card(
    record: TaskRecord,
    ceiling: Ceiling,
    limit: number,
    spent: number,
    unpriced: number,
    now: number,
  ): Card {
    const words = ceiling === "tokens" ? tokenWords : formatUsd;
    const step = this.step(record, limit, ceiling);
    const next = raisedLimit(limit, step, spent);
    const source = this.limitFor(record)?.source ?? "app";
    const setAt =
      source === "task"
        ? this.options.costLimits?.store.taskLimit(record.id)?.taskId === record.id
          ? "the limit set for this task"
          : "the limit set for the work above it"
        : source === "project"
          ? "the limit set for its project"
          : "the limit in Settings → Intelligence";
    const hasParts = this.options.tasks.graph.children(record.id).length > 0;
    const counted = hasParts ? "This task and the work under it have" : "This task has";
    const stopped = record.assignee
      ? "Its crewmate stopped at a safe point: the step it was running finished, and nothing new starts until you answer."
      : "Work under this task stops at a safe point, and nothing new starts until you answer.";
    const priced =
      unpriced > 0
        ? ` ${unpriced === 1 ? "One response" : `${unpriced} responses`} could not be priced and ${unpriced === 1 ? "adds" : "add"} nothing here.`
        : "";
    const muted =
      ceiling === "tokens"
        ? `<p class="inf-muted">The ceiling counts reported input, output, cache read and cache write tokens, including unpriced models, and a turn reports them only when it ends, so a task can pass its limit by up to one turn.${priced}</p>`
        : `<p class="inf-muted">The amount is the estimate Settings → Usage shows, at the models' listed prices, not your bill. Some models report their cost only when a turn ends, so a task can pass its limit by up to one turn.${priced}</p>`;
    return {
      id: costCardId(record.id),
      taskId: record.id,
      author: "host",
      priority: HOST_CARD_PRIORITY,
      title: costHoldTitle(record.title, ceiling === "tokens" ? tokenNoun(limit) : limit),
      meta: "",
      body: [
        `<p>${counted} spent about ${words(spent)}, past ${setAt}, ${words(limit)}. ${stopped}</p>`,
        `<p>Allow ${words(step)} more lets it go on until ${words(next)}. No limit for this task lets it finish without asking again. Stop here moves it to the backlog with its work kept. To set another amount, reply here.</p>`,
        muted,
      ].join(""),
      // A reply goes to the first mate, which can set another amount or
      // record the captain's words as the override (as on the stall card).
      answeredBy: "firstmate",
      actions: [
        {
          id: "allow-more",
          label: `Allow ${words(step)} more`,
          variant: "primary",
          default: true,
          effect: { kind: "host", op: "allow-cost", arg: record.id },
        },
        {
          id: "no-limit",
          label: "No limit for this task",
          variant: "secondary",
          effect: { kind: "host", op: "lift-cost-limit", arg: record.id },
        },
        {
          id: "stop-here",
          label: "Stop here",
          variant: "secondary",
          effect: { kind: "host", op: "stop-at-cost", arg: record.id },
        },
      ],
      status: "ready",
      createdAt: now,
    };
  }

  /**
   * The captain's click on a hold's card. Allow more raises this task's own
   * limit by one step past what it spent; No limit sets none on it; Stop
   * here moves every started task of its family to the backlog with its
   * work kept. Each lifts the hold, and the family's lanes carry on.
   */
  answer(taskId: string, answer: CostAnswer): void {
    const facts = this.options.costLimits;
    const record = this.options.tasks.get(taskId);
    if (!facts || !record) return;
    const hold = facts.store.hold(taskId);
    const now = this.host.now();
    if (answer === "allow") {
      if (hold?.limitTokens !== undefined) {
        const spent = facts.store.familySpend(taskId).tokens;
        const nextTokens = raisedLimit(
          hold.limitTokens,
          this.step(record, hold.limitTokens, "tokens"),
          spent,
        );
        const currentUsd = limitUsd(this.limitFor(record)?.limit ?? { none: true });
        this.setTaskLimit(
          taskId,
          currentUsd !== null ? { usd: currentUsd, tokens: nextTokens } : { tokens: nextTokens },
        );
        return;
      }
      const limit = hold?.limitUsd ?? limitUsd(this.limitFor(record)?.limit ?? { none: true });
      if (limit === null) {
        this.release(record.id);
        return;
      }
      const spent = facts.store.familySpend(taskId).usd;
      const next = raisedLimit(limit, this.step(record, limit), spent);
      const own = facts.store.limitOf("task", taskId);
      const explicitTokens = own && !("none" in own) ? own.tokens : undefined;
      this.setTaskLimit(
        taskId,
        explicitTokens !== undefined ? { usd: next, tokens: explicitTokens } : { usd: next },
      );
      return;
    }
    if (answer === "lift") {
      this.setTaskLimit(taskId, { none: true });
      return;
    }
    facts.store.clearHold(taskId);
    this.options.tasks.note(taskId, "stopped at its cost limit: moved to the backlog", {
      news: true,
      actor: "captain",
    });
    for (const member of this.family(taskId)) {
      if (member.kind !== "work" || member.status !== "active" || member.backlogSince != null)
        continue;
      const moved = this.host.moveToBacklog(member.id, {
        actor: "captain",
        via: "shell",
        decision: null,
      });
      if (!moved.ok) console.warn("[crew] a task at its cost limit stayed:", moved.text);
    }
    void this.host.sweepGates(now);
  }

  /**
   * Sets one task's own limit, on the captain's click or their words
   * (`update_task cost_limit`): a hold it no longer passes is lifted, and
   * its family carries on. Null lets the task follow the nearest answer
   * above it, then its project's or the app's limit again.
   */
  setTaskLimit(taskId: string, limit: CostLimit | null): void {
    const facts = this.options.costLimits;
    const record = this.options.tasks.get(taskId);
    if (!facts || !record) return;
    facts.store.setLimit("task", taskId, limit, this.host.now());
    const effectiveLimit = this.limitFor(record)?.limit ?? { none: true };
    const usd = limitUsd(effectiveLimit);
    const tokens = limitTokens(effectiveLimit);
    const words =
      limit === null
        ? "its cost limit follows the work above it, its project or the app again"
        : usd === null && tokens === null
          ? "no cost limit for this task"
          : `its limit is now ${limitWords(effectiveLimit)}`;
    this.options.tasks.note(taskId, words, { news: true });
    // An answer above a part also changes the limit beneath an already raised card.
    for (const member of this.family(taskId)) {
      const hold = facts.store.hold(member.id);
      if (!hold) continue;
      const memberLimit = this.limitFor(member)?.limit ?? { none: true };
      const effectiveUsd = limitUsd(memberLimit);
      const effectiveTokens = limitTokens(memberLimit);
      const spent = facts.store.familySpend(member.id);
      const usdClear = effectiveUsd === null || spent.usd < effectiveUsd;
      const tokensClear = effectiveTokens === null || spent.tokens < effectiveTokens;
      if (usdClear && tokensClear) this.release(member.id);
    }
  }

  /**
   * The captain's override changed on a task (`update_task override`): one
   * that passes the cost limit lifts the hold standing on it.
   */
  overrideChanged(taskId: string): void {
    const record = this.options.tasks.get(taskId);
    if (!record || !this.options.costLimits?.store.hold(taskId)) return;
    if (overridePasses(record.delivery, "cost-limit", record.delivery?.headSha))
      this.release(taskId);
  }

  private release(taskId: string): void {
    this.options.costLimits?.store.clearHold(taskId);
    this.host.takeDown(costCardId(taskId), "answered");
    const now = this.host.now();
    for (const member of this.family(taskId)) void this.host.sweepTaskLane(member.id, now);
    void this.host.sweepGates(now);
  }

  private stopFamily(rootId: string): void {
    for (const task of [...this.host.runtimes()]) {
      if (!task.turn.running || task.turn.closing || task.turn.pause) continue;
      if (!this.chain(task.id).some((record) => record.id === rootId)) continue;
      this.stopSafely(task);
    }
  }

  /**
   * One crewmate's turn stops where nothing is lost, as for an update: the
   * calls it runs finish and keep their results, and a lane row carries it
   * on once the captain lets it go on (`turn-resumed`, stopped at the cost
   * limit). Its end is a pause, never a failure (`turnComplete`). This Mac
   * cannot ask a session on another computer for its safe stop: its abort
   * ends a call still waiting on this Mac, as Interrupt does (docs/helper.md,
   * "Lost contact").
   */
  private stopSafely(task: TaskRuntime): void {
    const session = task.session;
    if (!session) return;
    const row = this.options.inbox.enqueue(task.id, {
      facts: { kind: "turn-resumed", stopped: "cost-limit" },
    });
    task.turn.hold({ row, cost: true });
    const stopped = session.stopSafely ? session.stopSafely() : session.abort();
    void Promise.resolve(stopped).catch((caught: unknown) => {
      console.warn("[crew] a turn at its cost limit could not be stopped:", caught);
    });
  }

  private chain(taskId: string): TaskRecord[] {
    const chain: TaskRecord[] = [];
    const seen = new Set<string>();
    let record = this.options.tasks.get(taskId);
    while (record && !seen.has(record.id)) {
      chain.push(record);
      seen.add(record.id);
      record = record.parentId ? this.options.tasks.get(record.parentId) : undefined;
    }
    return chain;
  }

  private family(taskId: string): TaskRecord[] {
    const out: TaskRecord[] = [];
    const seen = new Set<string>();
    const visit = (id: string) => {
      if (seen.has(id)) return;
      seen.add(id);
      const record = this.options.tasks.get(id);
      if (!record) return;
      out.push(record);
      for (const child of this.options.tasks.graph.children(id)) visit(child.id);
    };
    visit(taskId);
    return out;
  }
}
