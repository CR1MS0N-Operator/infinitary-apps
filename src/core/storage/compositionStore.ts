import type { AppDatabase } from "./db";

/**
 * Composition truth (round 2 of the AMP/Crucible plan, the captain's
 * "what actually fills context"): what a session launch serves the model,
 * recorded once per fresh conversation in `composition_snapshots` - the
 * base prompt, the captain-owned text served after it, every tool schema,
 * and every skill and instruction file, each by its byte size and SHA-256
 * with the text itself. The session assembly is byte-exact
 * (`piResourceLoader`, `SessionSpec`), so the row is the truth a panel
 * reads; `v_composition_v1` publishes it. This store is the table's one
 * writer.
 */

/** One part of what filled the launch's context. */
export type CompositionPart = {
  /** `prompt`, `served`, `tool`, `skill` or `instructions`. */
  kind: "prompt" | "served" | "tool" | "skill" | "instructions";
  /** The tool or skill name, or the instruction file's path; empty for the prompts. */
  name: string;
  bytes: number;
  sha256: string;
  text: string;
};

export type CompositionLaunch = {
  backend: string;
  provider: string | null;
  model: string | null;
  /** Null for a fresh conversation; the resume token when it continues one. */
  resumed: string | null;
  parts: CompositionPart[];
};

export class CompositionStore {
  constructor(private readonly db: AppDatabase) {}

  /**
   * Record one launch's composition. Nothing deduplicates the launch row:
   * a launch that re-opens the same conversation is a new row, because the
   * served text may have changed since it started. The parts themselves are
   * held once per hash in `composition_parts` - the prompt, instructions and
   * tool schemas repeat nearly byte-identical across a conversation's
   * launches, and nothing prunes the tables, so each launch's row stores
   * the part list as references and `v_composition_v1` reassembles the full
   * texts by joining on the hashes.
   */
  record(taskId: string, launch: CompositionLaunch, at: number): void {
    const write = this.db.transaction(() => {
      const upsertPart = this.db.prepare(
        // i18n-exempt: SQL, never shown to a person
        `INSERT OR IGNORE INTO composition_parts (sha256, bytes, text) VALUES (?, ?, ?)`,
      );
      for (const part of launch.parts) {
        upsertPart.run(part.sha256, part.bytes, part.text);
      }
      this.db
        .prepare(
          // i18n-exempt: SQL, never shown to a person
          `INSERT INTO composition_snapshots (task_id, at, backend, provider, model, resumed, composition_json)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          taskId,
          at,
          launch.backend,
          launch.provider,
          launch.model,
          launch.resumed,
          JSON.stringify(
            launch.parts.map((part) => ({
              kind: part.kind,
              name: part.name,
              bytes: part.bytes,
              sha256: part.sha256,
            })),
          ),
        );
    });
    write();
  }
}

// i18n-exempt: SQL, never shown to a person
export const COMPOSITION_TABLE = `
  CREATE TABLE IF NOT EXISTS composition_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id TEXT NOT NULL,
    at INTEGER NOT NULL,
    backend TEXT NOT NULL,
    provider TEXT,
    model TEXT,
    resumed TEXT,
    composition_json TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS composition_snapshots_task ON composition_snapshots (task_id, at);
`;

// i18n-exempt: SQL, never shown to a person
export const COMPOSITION_PARTS_TABLE = `
  CREATE TABLE IF NOT EXISTS composition_parts (
    sha256 TEXT PRIMARY KEY,
    bytes INTEGER NOT NULL,
    text TEXT NOT NULL
  );
`;
