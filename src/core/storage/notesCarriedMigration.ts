import type { AppDatabase } from "./db";

/**
 * Lines a crewmate added to a rule's notes after another task saved a newer
 * page (docs/automation.md, "A rule's notes"), kept for the next task serving
 * the rule to fold in. Empty on every existing install. `ScheduleStore` is
 * the only writer, for `Scheduler`; no published view reads it. Dropping the table reverses it
 * (docs/saved-data-compatibility.md, "Lines carried to a rule's next notes").
 */
export function addNotesCarried(db: AppDatabase): void {
  // i18n-exempt: SQL, never shown to a person
  db.exec(`
    CREATE TABLE schedule_notes_carried (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      schedule_id TEXT NOT NULL,
      task_id TEXT NOT NULL,
      text TEXT NOT NULL,
      at INTEGER NOT NULL,
      handed_to TEXT
    );
    CREATE INDEX schedule_notes_carried_rule ON schedule_notes_carried (schedule_id);
  `);
}
