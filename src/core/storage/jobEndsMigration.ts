import { addColumn } from "./addColumn";
import type { AppDatabase } from "./db";

/**
 * A background job the app's own quit stopped (docs/architecture.md,
 * "Event-driven bash"). The quit marks each running job's row as it sends
 * the kill and leaves the row for the next boot, which names the job as
 * stopped; a row still 0 at boot was running when the app ended without
 * its quit, and its command may have run on. Every row that exists starts
 * at 0. Written only by `JobStore`. No published view reads the column.
 * Additive and reversible: dropping the column undoes it.
 */
export function addJobStoppedByQuit(db: AppDatabase): void {
  addColumn(db, "jobs", "stopped_by_quit", "INTEGER NOT NULL DEFAULT 0");
}

/**
 * When the app's quit killed a background job, on its clock, and the end a
 * job's row keeps until its owner's lane holds it (`JobRowStore`,
 * src/core/session/conversationRules.ts). Null on every existing row: a
 * marked one reads as stopped with no time, so its run time says zero.
 * `JobStore` is the only writer; no published view reads either column.
 * Additive and reversible: dropping both columns undoes it.
 */
export function addJobEnds(db: AppDatabase): void {
  addColumn(db, "jobs", "stopped_at", "INTEGER");
  addColumn(db, "jobs", "exit", "TEXT");
}
