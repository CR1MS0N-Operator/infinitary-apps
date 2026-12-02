import { COMPOSITION_PARTS_TABLE, COMPOSITION_TABLE } from "./compositionStore";
import type { AppDatabase } from "./db";
import { TOOL_CALL_EVENTS_TABLE } from "./taskRepetitionStore";

/**
 * Round 2 of the composition-truth plan's migrations. They sit in their
 * own file because `migrations.ts` is past its size warning line; each is
 * a `(db) => void` migration like any other.
 */

/**
 * One row per completed tool call (round 2 composition-truth plan): the
 * published `v_tool_calls_v1` ranks from it, never from the merged streak
 * rows. `TaskRepetitionStore.consume` is the only writer, inside the same
 * ordering transaction as the streak; rows already consumed before this
 * migration are not reconstructed - the transcript journal's replay would
 * double-count them. Dropping the table reverses it.
 */
export function addToolCallEvents(db: AppDatabase): void {
  db.exec(TOOL_CALL_EVENTS_TABLE);
}

/**
 * Composition truth (round 2 of the composition-truth plan): what each
 * fresh conversation's launch serves the model, one row per launch.
 * `CompositionStore` is the only writer; `v_composition_v1` publishes it.
 * Dropping the table reverses it.
 */
export function addCompositionSnapshots(db: AppDatabase): void {
  db.exec(COMPOSITION_TABLE);
}

/**
 * The part texts the composition rows reference, deduplicated by hash:
 * the prompt, instructions and tool schemas repeat nearly byte-identical
 * across launches and nothing prunes the tables, so each launch's
 * `composition_json` holds the part list without the texts and
 * `v_composition_v1` reassembles them. Dropping the table reverses it.
 */
export function addCompositionParts(db: AppDatabase): void {
  db.exec(COMPOSITION_PARTS_TABLE);
}
