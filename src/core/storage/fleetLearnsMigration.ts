/**
 * The fleet-learns mining ledger (docs/fleet-learns.md): each task close the
 * host queued for mining, what its mining task is, when it ended, and how
 * many mining tasks have closed without mining it, so the closes one carried
 * are filed again rather than stamped mined for a lesson nobody wrote.
 * `FleetLearns` is the only writer; no published view reads it. Dropping the
 * table reverses it.
 *
 * The partial index on `mining_task_id` is what the sweep reads a mining
 * task's closes by, and what keeps those statements off the whole table.
 */
// i18n-exempt: SQL, never shown
export const migrateFleetLearnsLedger = `
  CREATE TABLE IF NOT EXISTS fleet_learns_mined (
    task_id TEXT PRIMARY KEY,
    queued_at INTEGER NOT NULL,
    mining_task_id TEXT,
    filed_at INTEGER,
    mined_at INTEGER,
    attempts INTEGER NOT NULL DEFAULT 0
  ) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS fleet_learns_pending ON fleet_learns_mined (filed_at, queued_at);
  CREATE INDEX IF NOT EXISTS fleet_learns_unmined ON fleet_learns_mined (mined_at) WHERE mined_at IS NULL;
  CREATE INDEX IF NOT EXISTS fleet_learns_filed ON fleet_learns_mined (filed_at) WHERE filed_at IS NOT NULL;
  CREATE INDEX IF NOT EXISTS fleet_learns_mining ON fleet_learns_mined (mining_task_id) WHERE mining_task_id IS NOT NULL;
`;
