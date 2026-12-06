import type { AppDatabase } from "./db";
import { indexedBy } from "./indexReadiness";
import { prepared } from "./statements";

/**
 * The run an event names, as `savedRunOf` (taskOrigin.ts) reads it: a saved
 * automation origin first, else the run kept beside another origin
 * (`RUN_NOTE_KEY`). The `task_events_run` indexes repeat these texts, and
 * SQLite uses an expression or partial index only for a query holding the
 * same text, so each read below names its index.
 */
// i18n-exempt: SQL, never shown to a person
const runField = (field: "ruleId" | "run") => `CASE WHEN json_valid(data_json) THEN CASE
  WHEN json_extract(data_json, '$.origin.kind') = 'automation'
    AND json_type(data_json, '$.origin.ruleId') = 'text'
    THEN json_extract(data_json, '$.origin.${field}')
  WHEN json_extract(data_json, '$.run.kind') = 'automation'
    AND json_type(data_json, '$.run.ruleId') = 'text'
    THEN json_extract(data_json, '$.run.${field}')
END END`;

export const RUN_RULE = runField("ruleId");
export const RUN_NUMBER = runField("run");

/** A note naming an automation run: every event `savedRunOf` answers for. */
// i18n-exempt: SQL, never shown to a person
export const RUN_EVENT = `kind = 'note' AND ${RUN_RULE} IS NOT NULL`;

/** The two indexes the read seeks: by the run named, and a task's run notes in timeline order. */
// i18n-exempt: SQL, never shown to a person
export const RUN_INDEXES = `
  CREATE INDEX IF NOT EXISTS task_events_run ON task_events (${RUN_RULE}, ${RUN_NUMBER}, task_id)
    WHERE ${RUN_EVENT};
  CREATE INDEX IF NOT EXISTS task_events_run_order ON task_events (task_id, at, id)
    WHERE ${RUN_EVENT};`;

/**
 * No earlier run note on the same task, since `savedRunOf`'s walk takes a
 * task's first one. Its bare column names resolve to the inner row, as the
 * index's own text needs to match.
 */
// i18n-exempt: SQL, never shown to a person
const noEarlierRunNote = (db: AppDatabase, task: string, after?: string) => `NOT EXISTS (
  SELECT 1 FROM task_events earlier ${indexedBy(db, "task_events_run_order")}
  WHERE earlier.task_id = ${task} AND ${RUN_EVENT}
  ${after ? `AND (earlier.at < ${after}.at OR (earlier.at = ${after}.at AND earlier.id < ${after}.id))` : ""})`;

/**
 * Every task whose work came from run `run` of rule `ruleId`, as
 * `TaskCapture.automationStart` answers it for each: a task whose first run
 * note names it, and a program's part with no run note of its own under a
 * program that came from it, at any depth. One statement seeks the run's
 * notes and the parts' parent edges; it never reads a task's timeline or
 * builds a record (INF-8306 part 1).
 */
export function runTaskIds(
  db: AppDatabase,
  ruleId: string,
  run: number,
  partsInProgramTable: boolean,
): string[] {
  // i18n-exempt: SQL, never shown to a person
  const part = partsInProgramTable
    ? `EXISTS (SELECT 1 FROM task_programs p WHERE p.task_id = t.id
        AND json_extract(p.value_json, '$.program_part') IS NOT NULL)`
    : `json_extract(t.shape_json, '$.program_part') IS NOT NULL`;
  // i18n-exempt: SQL, never shown to a person
  const sql = `WITH RECURSIVE round(id) AS (
      SELECT e.task_id FROM task_events e ${indexedBy(db, "task_events_run")}
      WHERE ${RUN_EVENT} AND ${RUN_RULE} = ? AND ${RUN_NUMBER} = ?
        AND ${noEarlierRunNote(db, "e.task_id", "e")}
      UNION
      SELECT t.id FROM tasks t JOIN round ON t.parent_id = round.id
      WHERE ${part} AND ${noEarlierRunNote(db, "t.id")}
    )
    SELECT id FROM round`;
  return (prepared(db, sql).all(ruleId, run) as { id: string }[]).map((row) => row.id);
}
