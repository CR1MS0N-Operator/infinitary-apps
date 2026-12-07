import type { WakeTier, WakeTierSource } from "@shared/wakeTiers";
import type { AppDatabase } from "./db";

/**
 * The wake tiers of ambient automation (docs/automation.md, "Wake tiers"),
 * the one writer of `wake_outcomes` and `wake_corrections`.
 *
 * `wake_outcomes` keeps each handled run's sorted tier: `interrupt` was
 * surfaced on its own card, `digest` waits for the daily flush
 * (`digested_at` when it went out), `silent` never surfaces. The row is
 * written once per run, so a restarted classification never surfaces twice.
 *
 * `wake_corrections` keeps the captain's corrections: which way an outcome
 * should have gone. The tier question reads them back as its facts, which
 * is the calibration; they are never instructions the host follows.
 */

export type WakeOutcome = {
  runId: number;
  scheduleId: string;
  at: number;
  tier: WakeTier;
  source: WakeTierSource;
  /** The failure's machine word when the answer failed, for the record. */
  reason?: string;
  /** What the run found, as surfaced on the interrupt card or the digest. */
  found: string;
  digestedAt?: number;
};

export type WakeCorrection = {
  id: number;
  scheduleId: string;
  runId: number | null;
  at: number;
  /** The tier the outcome took. */
  tier: WakeTier;
  /** The tier the captain asked for outcomes like it: quieter or louder. */
  correction: "quieter" | "louder";
  text: string;
};

type OutcomeRow = {
  run_id: number;
  schedule_id: string;
  at: number;
  tier: WakeTier;
  source: WakeTierSource;
  reason: string | null;
  found: string;
  digested_at: number | null;
};

function outcomeOf(row: OutcomeRow): WakeOutcome {
  return {
    runId: row.run_id,
    scheduleId: row.schedule_id,
    at: row.at,
    tier: row.tier,
    source: row.source,
    ...(row.reason ? { reason: row.reason } : {}),
    found: row.found,
    ...(row.digested_at !== null ? { digestedAt: row.digested_at } : {}),
  };
}

/**
 * The reason a word-bearing outcome's row carries between its quiet write
 * and the decision's answer. A quit in that window leaves the row as it
 * stands, so the outcome keeps its digest place instead of vanishing.
 */
export const WAKE_PENDING_REASON = "pending";

export class WakeTierStore {
  constructor(private readonly db: AppDatabase) {}

  /** Records a run's tier once; a second classification of the same run changes nothing. */
  record(outcome: Omit<WakeOutcome, "digestedAt">): boolean {
    // i18n-exempt: SQL, never shown to a person
    const written = this.db
      .prepare(
        `INSERT INTO wake_outcomes (run_id, schedule_id, at, tier, source, reason, found)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (run_id) DO NOTHING`,
      )
      .run(
        outcome.runId,
        outcome.scheduleId,
        outcome.at,
        outcome.tier,
        outcome.source,
        outcome.reason ?? null,
        outcome.found,
      );
    return written.changes > 0;
  }

  /**
   * The quiet row a word-bearing outcome takes before its decision answers
   * (`WAKE_PENDING_REASON`): interrupting needs a positive judgment, so the
   * outcome is already in the digest when the app quits mid-question. False
   * when the run already has its row.
   */
  recordPending(outcome: {
    runId: number;
    scheduleId: string;
    at: number;
    found: string;
  }): boolean {
    return this.record({
      ...outcome,
      tier: "digest",
      source: "default",
      reason: WAKE_PENDING_REASON,
    });
  }

  /**
   * The decision's tier replaces the quiet row written before it. False when
   * the row already went out in a flush: nothing may surface a second time.
   */
  upgrade(
    runId: number,
    answer: { tier: WakeTier; source: WakeTierSource; reason?: string | undefined },
  ): boolean {
    // i18n-exempt: SQL, never shown to a person
    const updated = this.db
      .prepare(
        `UPDATE wake_outcomes SET tier = ?, source = ?, reason = ?
         WHERE run_id = ? AND reason = ? AND digested_at IS NULL`,
      )
      .run(answer.tier, answer.source, answer.reason ?? null, runId, WAKE_PENDING_REASON);
    return updated.changes > 0;
  }

  /**
   * Runs a rule settled after this version arrived with no tier row: the
   * moments between a run's own settling and its quiet row, which a quit can
   * cut short. Outcomes from before the cutover belong to the history the
   * sorting never saw, so they get no tier.
   */
  unsortedRuns(scheduleId: string): { runId: number; found: string }[] {
    // i18n-exempt: SQL, never shown to a person
    const rows = this.db
      .prepare(
        `SELECT r.id AS run_id, r.found AS found FROM schedule_runs r
         LEFT JOIN wake_outcomes w ON w.run_id = r.id
         WHERE r.schedule_id = ? AND r.delivery = 'handled' AND w.run_id IS NULL
           AND r.settled_at >= (SELECT value FROM wake_state WHERE key = 'cutover')`,
      )
      .all(scheduleId) as { run_id: number; found: string | null }[];
    return rows.map((row) => ({ runId: row.run_id, found: row.found ?? "" }));
  }

  /**
   * The rules the latest digest flush carried: the batch a correction the
   * captain wrote in the card's own words speaks about.
   */
  lastFlushRules(): string[] {
    // i18n-exempt: SQL, never shown to a person
    const newest = this.db.prepare("SELECT MAX(digested_at) AS at FROM wake_outcomes").get() as {
      at: number | null;
    };
    if (newest.at === null) return [];
    // i18n-exempt: SQL, never shown to a person
    const rows = this.db
      .prepare("SELECT schedule_id FROM wake_outcomes WHERE digested_at = ?")
      .all(newest.at) as { schedule_id: string }[];
    return [...new Set(rows.map((row) => row.schedule_id))];
  }

  ofRun(runId: number): WakeOutcome | undefined {
    // i18n-exempt: SQL, never shown to a person
    const row = this.db.prepare("SELECT * FROM wake_outcomes WHERE run_id = ?").get(runId) as
      | OutcomeRow
      | undefined;
    return row ? outcomeOf(row) : undefined;
  }

  /** The digest items still waiting for the flush, oldest first. */
  awaitingDigest(): WakeOutcome[] {
    // i18n-exempt: SQL, never shown to a person
    const rows = this.db
      .prepare(
        "SELECT * FROM wake_outcomes WHERE tier = 'digest' AND digested_at IS NULL ORDER BY at",
      )
      .all() as OutcomeRow[];
    return rows.map(outcomeOf);
  }

  /** Marks the flush's items sent at `at`; items still waiting for their own flush keep waiting. */
  markDigested(runIds: readonly number[], at: number): void {
    // i18n-exempt: SQL, never shown to a person
    const mark = this.db.prepare("UPDATE wake_outcomes SET digested_at = ? WHERE run_id = ?");
    for (const runId of runIds) mark.run(at, runId);
  }

  correct(correction: Omit<WakeCorrection, "id">): void {
    // i18n-exempt: SQL, never shown to a person
    this.db
      .prepare(
        `INSERT INTO wake_corrections (schedule_id, run_id, at, tier, correction, text)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        correction.scheduleId,
        correction.runId,
        correction.at,
        correction.tier,
        correction.correction,
        correction.text,
      );
  }

  /** A rule's corrections, oldest first, as the tier question reads them. */
  correctionsOf(scheduleId: string): WakeCorrection[] {
    // i18n-exempt: SQL, never shown to a person
    const rows = this.db
      .prepare("SELECT * FROM wake_corrections WHERE schedule_id = ? ORDER BY at, id")
      .all(scheduleId) as {
      id: number;
      schedule_id: string;
      run_id: number | null;
      at: number;
      tier: WakeTier;
      correction: "quieter" | "louder";
      text: string;
    }[];
    return rows.map((row) => ({
      id: row.id,
      scheduleId: row.schedule_id,
      runId: row.run_id,
      at: row.at,
      tier: row.tier,
      correction: row.correction,
      text: row.text,
    }));
  }

  /**
   * Drops a rule's rows with it, as its runs and notes go. Corrections go
   * with the rule they calibrated; an outcome still waiting for the
   * digest keeps its row so the batch it joined still surfaces it. Every
   * row that already surfaced goes, the digest rows with them.
   */
  dropRule(scheduleId: string): void {
    // i18n-exempt: SQL, never shown to a person
    this.db.prepare("DELETE FROM wake_corrections WHERE schedule_id = ?").run(scheduleId);
    // i18n-exempt: SQL, never shown to a person
    this.db
      .prepare(
        `DELETE FROM wake_outcomes WHERE schedule_id = ?
         AND (digested_at IS NOT NULL OR tier != 'digest')`,
      )
      .run(scheduleId);
  }

  /**
   * A rule's outcome rows go with the run rows the 30-day rule trims
   * (`ScheduleStore.trimRuns`): an outcome whose run the record no longer
   * keeps has nothing left to show. A digest row still waiting for its
   * flush keeps its row until it goes out.
   */
  trimSettled(scheduleId: string): void {
    // i18n-exempt: SQL, never shown to a person
    this.db
      .prepare(
        `DELETE FROM wake_outcomes WHERE schedule_id = ?
         AND (tier != 'digest' OR digested_at IS NOT NULL)
         AND NOT EXISTS (SELECT 1 FROM schedule_runs WHERE id = wake_outcomes.run_id)`,
      )
      .run(scheduleId);
  }
}
