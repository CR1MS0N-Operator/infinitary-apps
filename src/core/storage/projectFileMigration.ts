import { addColumn } from "./addColumn";
import type { AppDatabase } from "./db";

/**
 * A rule a project's own files declare (docs/project-files.md): the
 * repository and key that name it, and the commit whose text it runs, on
 * each schedule, and the commit each run sent, on each run. Null on every
 * existing row, which is a rule saved in the app. A rule keeps one row per
 * repository and key, so a restart or a second read never makes a second
 * rule. `ScheduleStore` is the only writer; no published view reads either
 * table. Dropping the index and the four columns reverses it.
 */
export function addProjectFileRuleColumns(db: AppDatabase): void {
  addColumn(db, "schedules", "source_repo", "TEXT");
  addColumn(db, "schedules", "source_key", "TEXT");
  addColumn(db, "schedules", "source_commit", "TEXT");
  addColumn(db, "schedule_runs", "source_commit", "TEXT");
  // i18n-exempt: SQL, never shown to a person
  db.exec(
    "CREATE UNIQUE INDEX IF NOT EXISTS schedules_source ON schedules (source_repo, source_key) WHERE source_repo IS NOT NULL",
  );
}
