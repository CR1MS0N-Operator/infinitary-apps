import type { AppDatabase } from "./db";

/**
 * The wake tiers of ambient automation (docs/automation.md, "Wake
 * tiers"): each handled run's sorted tier, the captain's corrections
 * that calibrate it, and the moment this version first arrived.
 * `WakeTierStore` is the only writer; no published view reads them.
 * Dropping all three tables reverses it.
 *
 * `wake_state`'s one row bounds the startup recovery: a run settled
 * before this version arrived belongs to the history the sorting never
 * saw, and giving it a tier would show the captain outcomes no
 * question ever read.
 */
export function migrateWakeTiers(db: AppDatabase): void {
  db.exec(`
    CREATE TABLE wake_outcomes (
      run_id INTEGER PRIMARY KEY,
      schedule_id TEXT NOT NULL,
      at INTEGER NOT NULL,
      tier TEXT NOT NULL,
      source TEXT NOT NULL,
      reason TEXT,
      found TEXT NOT NULL,
      digested_at INTEGER
    );
    CREATE INDEX wake_outcomes_digest ON wake_outcomes (tier, digested_at);
    CREATE INDEX wake_outcomes_flush ON wake_outcomes (digested_at);
    CREATE INDEX wake_outcomes_rule ON wake_outcomes (schedule_id);
    CREATE TABLE wake_corrections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      schedule_id TEXT NOT NULL,
      run_id INTEGER,
      at INTEGER NOT NULL,
      tier TEXT NOT NULL,
      correction TEXT NOT NULL,
      text TEXT NOT NULL
    );
    CREATE INDEX wake_corrections_rule ON wake_corrections (schedule_id, at);
    CREATE TABLE wake_state (
      key TEXT PRIMARY KEY,
      value INTEGER NOT NULL
    );
    INSERT INTO wake_state (key, value)
      VALUES ('cutover', CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
  `);
}
