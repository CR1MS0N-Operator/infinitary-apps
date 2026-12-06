/**
 * The fleet learns (docs/fleet-learns.md): while a runbook that asks for
 * the fleet-learns wake is on, every closed task is mined once, so what it
 * taught reaches durable knowledge instead of dying with its record.
 *
 * The host's part is typed facts only: a close older than the delay, not a
 * mining task itself, not already in the ledger, becomes one pending row;
 * a sweep files at most a few mining tasks a day, each an internal step
 * the ready sweep starts. Every judgment - what the task taught, what is
 * worth keeping, what hardens into a skill or a rule - belongs to the
 * mining crewmate, guided by the runbook's skill.
 */

import { createHash } from "node:crypto";
import {
  FLEET_LEARNS_WAKE,
  FLEET_MINING_DAILY_CAP,
  FLEET_MINING_DELAY_MS,
  FLEET_MINING_FILINGS_CAP,
  FLEET_MINING_SWEEP_CAP,
  FLEET_MINING_TITLE_PREFIX,
} from "@shared/fleetLearns";
import type { AppDatabase } from "../storage/db";
import type { TaskRecord } from "../storage/taskRecords";
import type { TaskService } from "../tasks/taskService";
import type { Ticker } from "./ticker";

/** Close reasons whose work taught the fleet something worth mining. */
const MINED_REASONS = new Set(["landed", "merged", "answered", "finished"]);

/**
 * Close reasons that say a mining task never did its work, so the closes it
 * carried go back to pending for another attempt rather than being stamped
 * mined for a lesson nobody wrote.
 */
const RETRY_REASONS = new Set(["failed", "discarded", "cancelled"]);

export type FleetLearnsOptions = {
  db: AppDatabase;
  tasks: Pick<TaskService, "get" | "create" | "timeline">;
  /** Whether an enabled runbook asks for the wake, read at each use. */
  watched: () => boolean;
  now: () => number;
};

type MinedRow = {
  task_id: string;
  queued_at: number;
  mining_task_id: string | null;
  filed_at: number | null;
  mined_at: number | null;
  attempts: number;
};

/**
 * The mining task one batch of closes gets, deterministic so a retried filing
 * files nothing twice. The attempt number tells a new try after a failed
 * mining task from the one that failed.
 */
export function miningTaskId(taskIds: readonly string[], attempt = 0): string {
  return createHash("sha256")
    .update(`fleet-learns:${attempt}:${[...taskIds].sort().join(",")}`)
    .digest("hex")
    .slice(0, 8);
}

/** Whether a close is worth a mining pass, by typed facts alone. */
export function minable(record: Pick<TaskRecord, "closedReason" | "title" | "shape">): boolean {
  if (!record.closedReason || !MINED_REASONS.has(record.closedReason)) return false;
  if (record.title.startsWith(FLEET_MINING_TITLE_PREFIX)) return false;
  if (record.shape?.internal_step) {
    // Other host-filed steps (after-merge continuations) taught their own
    // work; only mining tasks themselves are excluded above by title.
  }
  return true;
}

/** The sentences a mining task's brief carries, built from typed facts alone. */
export function miningGoal(rows: { key: string; title: string }[]): string {
  const listed = rows.map((row) => `- ${row.key} "${row.title}"`).join("\n");
  // i18n-exempt: served to the mining agent and saved as its task's record, in the project's own English as every host-filed brief
  return [
    `Mine what these closed tasks taught the fleet, so every completed task makes the next one smarter:`,
    listed,
    ``,
    `Read the fleet-mining skill first and follow it exactly. For each task, read its record, cards and reports with the tasks tool; mine only what the record shows: what surprised the crewmate, what the captain corrected, what proof was gathered and what mistake would repeat. Publish durable lessons as knowledge findings citing the task's report; revise the matching fleet-lesson concept rather than duplicating one. Record rule and skill candidates in your report's typed result, as the skill says. When a task taught nothing durable, record nothing for it. Report per task: mined entries by id, candidates, or nothing.`,
  ].join("\n");
}

export class FleetLearns {
  constructor(private readonly options: FleetLearnsOptions) {}

  /**
   * Queue newly closed tasks for mining: the discovery pass, cheap and
   * idempotent, run on the shared ticker and once after the runbooks settle.
   */
  discover(): void {
    if (!this.options.watched()) return;
    const now = this.options.now();
    const horizon = now - 90 * 24 * 60 * 60 * 1000;
    // i18n-exempt: SQL, never shown
    const recent = this.options.db
      .prepare(
        "SELECT id, closed_at AS closedAt FROM tasks WHERE closed_at IS NOT NULL AND closed_at >= ? ORDER BY closed_at LIMIT ?",
      )
      .all(horizon, 500) as { id: string; closedAt: number }[];
    // i18n-exempt: SQL, never shown
    const insert = this.options.db.prepare(
      "INSERT OR IGNORE INTO fleet_learns_mined (task_id, queued_at) VALUES (?, ?)",
    );
    for (const row of recent) {
      if (row.closedAt === null || row.closedAt > now - FLEET_MINING_DELAY_MS) continue;
      const record = this.options.tasks.get(row.id);
      if (!record || !minable(record)) continue;
      insert.run(row.id, row.closedAt);
    }
  }

  /**
   * File mining tasks for pending closes, bounded per sweep and per day.
   * One batch per sweep, so related closes mined together cost one agent.
   */
  sweep(): void {
    if (!this.options.watched()) return;
    const now = this.options.now();
    // Bind the ledger where a filed mining task has closed, so the record
    // shows what was mined; one indexed read per sweep, never per close.
    // i18n-exempt: SQL, never shown
    const unmined = this.options.db
      .prepare(
        "SELECT mining_task_id FROM fleet_learns_mined WHERE mined_at IS NULL AND mining_task_id IS NOT NULL",
      )
      .all() as { mining_task_id: string }[];
    for (const id of new Set(unmined.map((row) => row.mining_task_id))) {
      const mining = this.options.tasks.get(id);
      if (!mining || mining.closedAt === null) continue;
      if (mining.closedReason && RETRY_REASONS.has(mining.closedReason)) this.requeue(id);
      else this.noteMined(id);
    }
    const dayStart = now - 24 * 60 * 60 * 1000;
    // The day's filings are read from the mining tasks the host filed, not the
    // ledger's filed_at: a requeued close clears its filed_at, and counting
    // that would free the day's slot each failed mining task used.
    // i18n-exempt: SQL, never shown
    const filedToday = (
      this.options.db
        .prepare("SELECT COUNT(*) AS n FROM tasks WHERE created_at >= ? AND title LIKE ?")
        .get(dayStart, `${FLEET_MINING_TITLE_PREFIX}%`) as { n: number }
    ).n;
    if (filedToday >= FLEET_MINING_DAILY_CAP) return;
    // i18n-exempt: SQL, never shown
    const pending = this.options.db
      .prepare(
        "SELECT task_id, queued_at, mining_task_id, filed_at, mined_at, attempts FROM fleet_learns_mined WHERE filed_at IS NULL AND attempts < ? ORDER BY filed_at, queued_at LIMIT ?",
      )
      .all(FLEET_MINING_FILINGS_CAP, FLEET_MINING_SWEEP_CAP * 8) as MinedRow[];
    if (pending.length === 0) return;
    const batch = pending.slice(0, FLEET_MINING_SWEEP_CAP * 4);
    const rows = batch.flatMap((row) => {
      const record = this.options.tasks.get(row.task_id);
      return record ? [{ id: row.task_id, key: record.key, title: record.title }] : [];
    });
    if (rows.length === 0) {
      // Every pending close's record is gone: mark them mined so the ledger moves on.
      // i18n-exempt: SQL, never shown
      const mark = this.options.db.prepare(
        "UPDATE fleet_learns_mined SET mined_at = ? WHERE task_id = ?",
      );
      for (const row of batch) mark.run(now, row.task_id);
      return;
    }
    const attempt = batch.reduce((most, row) => Math.max(most, row.attempts), 0);
    const id = miningTaskId(
      rows.map((row) => row.id),
      attempt,
    );
    const existing = this.options.tasks.get(id);
    if (existing && existing.closedAt === null) {
      // A restart or a retried sweep: the task is still open; bind the ledger rows to it.
      // i18n-exempt: SQL, never shown
      const bind = this.options.db.prepare(
        "UPDATE fleet_learns_mined SET mining_task_id = ?, filed_at = ? WHERE task_id = ? AND filed_at IS NULL",
      );
      for (const row of batch) bind.run(id, now, row.task_id);
      return;
    }
    if (existing) {
      // This batch's mining task died before its ledger rows were bound, so
      // the next attempt files a task of its own rather than binding a dead one.
      // i18n-exempt: SQL, never shown
      const nextAttempt = this.options.db.prepare(
        "UPDATE fleet_learns_mined SET attempts = attempts + 1 WHERE task_id = ?",
      );
      for (const row of batch) nextAttempt.run(row.task_id);
      return;
    }
    const goal = miningGoal(rows);
    const firstRow = rows[0] as (typeof rows)[number];
    // i18n-exempt: a task's title and prompt are record content the host writes in English, as the after-merge steps' are
    const title =
      rows.length === 1
        ? `${FLEET_MINING_TITLE_PREFIX}"${firstRow.title}" taught`
        : `${FLEET_MINING_TITLE_PREFIX}${rows.length} closed tasks taught`;
    const first = this.options.tasks.get(firstRow.id);
    const names = rows.map((row) => `${row.key} "${row.title}"`).join("; ");
    const record = this.options.tasks.create({
      id,
      kind: "work",
      // i18n-exempt: record content, as above
      title:
        title.length > 80
          ? `${FLEET_MINING_TITLE_PREFIX}${rows.length} closed tasks taught`
          : title,
      goal,
      prompt: [
        // i18n-exempt: record content, as above
        goal,
        ``,
        // i18n-exempt: record content, as above
        `This task was filed by the host because the Fleet learns runbook is on: ${rows.length === 1 ? "this task closed" : "these tasks closed"} (${names}). It is the fleet's own memory work; the captain did not ask for its result.`,
      ].join("\n"),
      repoId: first?.repoId ?? null,
      projectId: first?.projectId,
      shape: { kind: "retrieval", kind_source: "firstmate:declared", internal_step: true },
      startPolicy: "when-ready",
      actor: "host",
      createdAt: now,
    });
    // i18n-exempt: SQL, never shown
    const mark = this.options.db.prepare(
      "UPDATE fleet_learns_mined SET mining_task_id = ?, filed_at = ? WHERE task_id = ?",
    );
    for (const row of batch) mark.run(record.id, now, row.task_id);
  }

  /** Bind the ledger when a mining task closes, so the record shows what was mined. */
  noteMined(miningTaskIdValue: string): void {
    // i18n-exempt: SQL, never shown
    this.options.db
      .prepare("UPDATE fleet_learns_mined SET mined_at = ? WHERE mining_task_id = ?")
      .run(this.options.now(), miningTaskIdValue);
  }

  /**
   * Return a mining task's closes to pending after it closed without mining,
   * one attempt further: the sweep then files a new mining task for them.
   */
  requeue(miningTaskIdValue: string): void {
    // i18n-exempt: SQL, never shown
    this.options.db
      .prepare(
        "UPDATE fleet_learns_mined SET mining_task_id = NULL, filed_at = NULL, mined_at = NULL, attempts = attempts + 1 WHERE mining_task_id = ?",
      )
      .run(miningTaskIdValue);
  }

  /** The mining state of one closed task, for the record and tests. */
  state(taskId: string): MinedRow | undefined {
    // i18n-exempt: SQL, never shown
    return this.options.db
      .prepare("SELECT * FROM fleet_learns_mined WHERE task_id = ?")
      .get(taskId) as MinedRow | undefined;
  }
}

/**
 * Home wiring: the discovery pass on the shared ticker's hour, the filing
 * sweep every few minutes, both gated on an enabled runbook asking for the
 * fleet-learns wake.
 */
export function startHomeFleetLearns({
  db,
  tasks,
  runbooks,
  ticker,
}: {
  db: AppDatabase;
  tasks: FleetLearnsOptions["tasks"];
  runbooks: { wakes(): ReadonlySet<string> };
  ticker: Pick<Ticker, "now" | "register">;
}): FleetLearns {
  const service = new FleetLearns({
    db,
    tasks,
    watched: () => runbooks.wakes().has(FLEET_LEARNS_WAKE),
    now: ticker.now,
  });
  service.discover();
  ticker.register("fleet-learns-discover", 60 * 60 * 1000, () => service.discover());
  ticker.register("fleet-learns-sweep", 5 * 60 * 1000, () => service.sweep());
  return service;
}
