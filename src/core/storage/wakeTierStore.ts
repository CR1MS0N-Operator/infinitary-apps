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

export class WakeTierStore {
  constructor(private readonly db: AppDatabase) {}

  /** Records a run's tier once; a second classification of the same run changes nothing. */
  record(outcome: Omit<WakeOutcome, "digestedAt">): boolean {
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

  ofRun(runId: number): WakeOutcome | undefined {
    const row = this.db.prepare("SELECT * FROM wake_outcomes WHERE run_id = ?").get(runId) as
      | OutcomeRow
      | undefined;
    return row ? outcomeOf(row) : undefined;
  }

  /** The digest items still waiting for the flush, oldest first. */
  awaitingDigest(): WakeOutcome[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM wake_outcomes WHERE tier = 'digest' AND digested_at IS NULL ORDER BY at",
      )
      .all() as OutcomeRow[];
    return rows.map(outcomeOf);
  }

  /** Marks the flush's items sent at `at`; items still waiting for their own flush keep waiting. */
  markDigested(runIds: readonly number[], at: number): void {
    const mark = this.db.prepare("UPDATE wake_outcomes SET digested_at = ? WHERE run_id = ?");
    for (const runId of runIds) mark.run(at, runId);
  }

  correct(correction: Omit<WakeCorrection, "id">): void {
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
   * digest keeps its row so the batch it joined still surfaces it.
   */
  dropRule(scheduleId: string): void {
    this.db.prepare("DELETE FROM wake_corrections WHERE schedule_id = ?").run(scheduleId);
    this.db
      .prepare(
        "DELETE FROM wake_outcomes WHERE schedule_id = ? AND (digested_at IS NOT NULL OR tier = 'silent')",
      )
      .run(scheduleId);
  }
}
