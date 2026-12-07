import { existsSync, mkdirSync, openSync, closeSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { REX_MIRROR_BLOCKED_KINDS, type RexMirrorState } from "@shared/rexMirror";
import type { TaskRecord } from "../storage/taskRecords";
import { sessionDialectAt, sessionFilesIn, readSession } from "../storage/sessionReader";
import { renderEntries, renderEntry, statusSequence } from "./render";

/**
 * One task's mirror (docs/rex-mirror.md, "The mirror"): a Rex session whose
 * pane the person watches, and the two files behind it.
 *
 * - `render` holds the pane's own text: the crewmate's turns and tool output
 *   as they land, each status report, and the note of a line forwarded into
 *   the app. The pane program prints it.
 * - `typed` holds the lines a person typed in the pane. The core reads them
 *   and forwards each into the app's steer lane, then empties the file.
 *
 * The mirror never writes to the agent. Reading is the crewmate's own session
 * file, which the app already keeps; the only thing the mirror adds to the
 * session is a line in a pane.
 */
export type MirrorFiles = { render: string; typed: string };

export type TaskMirror = {
  taskId: string;
  key: string;
  label: string;
  sessionId: string;
  files: MirrorFiles;
  /** The byte offset of the session file the pane has drawn up to. */
  offset: number;
  /** The dialect the file is written in, read from its first line. */
  dialect: "pi" | "claude";
  state: RexMirrorState;
  /** What a blocked mirror waits for, and the words it says. */
  blocked: { kind: (typeof REX_MIRROR_BLOCKED_KINDS)[number]; message: string } | null;
  /** The file the mirror has been reading, for a task whose session moves. */
  sessionFile: string | null;
};

/** Where a task's mirror files live, under the app's own data folder. */
export function mirrorDir(paths: { userData: string }, taskId: string): string {
  return join(paths.userData, "rex-mirror", taskId.replace(/[^A-Za-z0-9-]/g, ""));
}

export function mirrorFiles(paths: { userData: string }, taskId: string): MirrorFiles {
  const dir = mirrorDir(paths, taskId);
  return { render: join(dir, "pane.txt"), typed: join(dir, "typed.txt") };
}

/** Make a mirror's folder and its two files, without ever writing over what a person typed. */
export function openMirrorFiles(paths: { userData: string }, taskId: string): MirrorFiles {
  const files = mirrorFiles(paths, taskId);
  mkdirSync(dirname(files.render), { recursive: true });
  for (const path of [files.render, files.typed]) {
    if (existsSync(path)) continue;
    closeSync(openSync(path, "a", 0o600));
  }
  return files;
}

/** Append to a mirror's render stream, which only the core writes. */
export function appendRender(files: MirrorFiles, text: string): void {
  writeFileSync(files.render, text, { flag: "a", mode: 0o600 });
}

/**
 * The whole of a crewmate's record drawn into a pane: a restart's re-render,
 * so review picks up where it was, and the first render of a task whose
 * transcript already holds turns.
 */
export function drawWholeSession(
  task: TaskRecord,
  sessionFile: string | null,
  files: MirrorFiles,
): { drawn: number; dialect: "pi" | "claude" } {
  const header = `── ${task.key} · ${task.title}\n`;
  if (!sessionFile || !existsSync(sessionFile)) {
    // i18n-exempt: the pane's own text, drawn in a terminal the person watches in Rex
    writeFileSync(files.render, `${header}(no session yet)\n`, { mode: 0o600 });
    return { drawn: 0, dialect: "pi" };
  }
  const read = readSession(sessionFile);
  const lines = renderEntries(read.entries);
  writeFileSync(files.render, [header.replace(/\n$/, ""), ...lines, ""].join("\n"), {
    mode: 0o600,
  });
  return { drawn: lines.length, dialect: read.dialect };
}

/** The session file a task's crewmate writes, whichever backend served it. */
export function sessionFileOf(task: TaskRecord): string | null {
  if (task.sessionFile && existsSync(task.sessionFile)) return task.sessionFile;
  return null;
}

/** The newest session file in a task's record folder, for a backend that names its file another way. */
export function newestSessionIn(dir: string): string | null {
  const files = sessionFilesIn(dir);
  return files.length > 0 ? (files[files.length - 1] ?? null) : null;
}

/** The status a task's own record says its mirror carries now. */
export function stateOfTask(task: TaskRecord, blocked: TaskMirror["blocked"]): RexMirrorState {
  if (task.status === "done" || task.status === "dropped") {
    return task.closedReason === "failed" ? "error" : "done";
  }
  if (blocked) return "blocked";
  if (task.activity === "running" || task.activity === "starting") return "working";
  return task.activity === "interrupted" ? "error" : "idle";
}

/**
 * The status report a state's transition writes into the pane. `idle` writes
 * nothing: the protocol has no idle report in this build's own sender, and a
 * pane that never wrote one reads as idle already.
 */
export function statusReport(
  state: RexMirrorState,
  detail: { blocked: TaskMirror["blocked"]; why?: string },
): string {
  if (state === "blocked" && detail.blocked) {
    return statusSequence("blocked", {
      kind: detail.blocked.kind,
      message: detail.blocked.message,
    });
  }
  if (state === "working") return statusSequence("working", { message: detail.why });
  if (state === "done") return statusSequence("done", { message: detail.why });
  if (state === "error") return statusSequence("error", { message: detail.why });
  return "";
}

/**
 * The note a forwarded line writes back into the pane, so a person watching
 * from the phone sees that their line went into the app's own lane.
 */
export function forwardedNote(text: string, action: "steer" | "interrupt"): string[] {
  // i18n-exempt: the pane's own note, drawn in a terminal the person watches in Rex
  const verb = action === "interrupt" ? "Interrupt sent" : "Sent to the crewmate";
  return [`── ${verb}: ${text.trim()}`, ""];
}

/** One line of a session file's own text, drawn, or none when it is not the conversation. */
export function drawAppendedLine(line: string): string[] {
  const trimmed = line.trim();
  if (!trimmed) return [];
  try {
    const entry: unknown = JSON.parse(trimmed);
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
    return renderEntry(entry as Record<string, unknown>);
  } catch {
    // A half-written last line: the next read draws it whole.
    return [];
  }
}

/** Whether a file the mirror reads is a Pi session's own record. */
export function dialectOf(path: string): "pi" | "claude" {
  return sessionDialectAt(path) ?? "pi";
}

/** A transcript's first line, for a test that wants the header a mirror read. */
export function firstLineOf(path: string): string {
  try {
    return readFileSync(path, "utf8").split("\n")[0] ?? "";
  } catch {
    return "";
  }
}
