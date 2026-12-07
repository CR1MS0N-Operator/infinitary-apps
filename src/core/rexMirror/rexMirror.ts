import { readFileSync, writeFileSync } from "node:fs";
import type { FmEvent } from "@shared/events";
import * as m from "@shared/i18n/messages.generated";
import { said, saidLine } from "@shared/i18n/said";
import {
  type RexMirrorState,
  type RexMirrorStatus,
  type RexMirrorWhy,
  rexMirrorLineAction,
} from "@shared/rexMirror";
import { readSessionDelta } from "../storage/sessionReader";
import type { SettingsStore } from "../storage/settingsStore";
import type { TaskRecord } from "../storage/taskRecords";
import {
  appendRender,
  drawAppendedLine,
  drawWholeSession,
  forwardedNote,
  mirrorFiles,
  openMirrorFiles,
  sessionFileOf,
  stateOfTask,
  statusReport,
  type TaskMirror,
} from "./mirror";
import { type PaneProgram, type RexBuild, type RexCli, rexMirrorLabel } from "./rexCli";

/**
 * The mirror service (docs/rex-mirror.md): one Rex session per open task,
 * started when the person turns the mirror on and kept current from each
 * crewmate's own session file, with the typed lines a person writes in a pane
 * forwarded into the app's steer lane.
 *
 * It is watch-only by design. It never writes to an agent and never sends a
 * keystroke: the only things it asks of Rex are `new`, `ls`, `send` (which
 * carries a line the app's own steer lane then handles) and `kill`.
 *
 * A missing or refusing Rex server costs the mirror, never the work: every
 * step ends off, one feed line says why the first time, and the next tick
 * tries again.
 */
export type RexMirrorDeps = {
  settings: SettingsStore;
  paths: { userData: string };
  rex: RexCli;
  /** The command a pane runs, and the environment that points it at a task's two files. */
  paneCommand: (files: { render: string; typed: string }) => PaneProgram;
  /** The tasks the app holds now, as its one task writer reads them. */
  tasks: () => TaskRecord[];
  /** The line a person typed in a pane, handed to the app's own steer lane. */
  steer: (taskId: string, text: string) => Promise<void>;
  /** The stop word, handed to the app's own interrupt. */
  interrupt: (taskId: string) => Promise<void>;
  /** One feed line, through the app's one event seam. */
  note: (event: FmEvent) => void;
  /** Where a crewmate's transcript lives, by the record its task keeps. */
  transcriptOf: (task: TaskRecord) => { path: string | null } | null;
  /** What a card waiting on the person says, for a blocked mirror; null when none waits. */
  waitingCard: (
    taskId: string,
  ) => { title: string; kind: "question" | "permission" | "auth" } | null;
  log?: (line: string) => void;
};

/** How many open tasks the mirror follows at once: Rex holds 64 sessions by default. */
export const MIRROR_TASKS_MAX = 24;

function saidOf(why: RexMirrorWhy) {
  return saidLine(said(why === "missing" ? "feedRexMirrorOffMissing" : "feedRexMirrorOffSilent"));
}

export class RexMirror {
  private readonly mirrors = new Map<string, TaskMirror>();
  private state: RexMirrorStatus["state"] = "starting";
  private why: RexMirrorWhy | undefined;
  /** What this rex build said it is, for the status line; null until the first answer. */
  private build: RexBuild | null = null;
  private busy = false;

  constructor(private readonly deps: RexMirrorDeps) {}

  /** Settings' own switch: whether the person turned the mirror on. */
  get on(): boolean {
    return this.deps.settings.getRexMirrorEnabled();
  }

  status(): RexMirrorStatus {
    const running = this.on && this.state === "running";
    return {
      on: this.on,
      state: this.on ? this.state : "off",
      ...(this.build ? { rexVersion: this.build.version, rexRevision: this.build.revision } : {}),
      mirrors: [...this.mirrors.values()].map((mirror) => ({
        taskId: mirror.taskId,
        state: mirror.state,
        label: mirror.label,
      })),
      ...(this.on && !running && this.why ? { why: this.why } : {}),
    };
  }

  /**
   * One pass: start what is missing, end what closed, draw what was appended,
   * forward what a person typed, and carry each task's status.
   */
  async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      if (!this.on) {
        await this.stopAll();
        this.state = "off";
        this.why = undefined;
        return;
      }
      const build = await this.deps.rex.describe();
      if (!build) {
        await this.goOff("missing");
        return;
      }
      this.build = build;
      const sessions = await this.deps.rex.sessions();
      if (sessions === null) {
        await this.goOff("silent");
        return;
      }
      this.state = "running";
      this.why = undefined;
      const open = this.deps
        .tasks()
        .filter((task) => task.status === "open" || task.status === "active");
      const following = open.slice(0, MIRROR_TASKS_MAX);
      for (const task of following) await this.follow(task, sessions);
      const keeping = new Set(following.map((task) => task.id));
      for (const mirror of [...this.mirrors.values()]) {
        if (!keeping.has(mirror.taskId)) await this.end(mirror);
      }
    } catch (error) {
      this.deps.log?.(`[rex-mirror] ${String(error)}`);
      await this.goOff("silent");
    } finally {
      this.busy = false;
    }
  }

  /** Act on the switch at once, rather than at the next tick. */
  async switched(): Promise<void> {
    if (this.on) {
      await this.tick();
      return;
    }
    await this.stopAll();
    this.state = "off";
    this.why = undefined;
  }

  private async goOff(why: RexMirrorWhy): Promise<void> {
    const was = this.state;
    this.state = "off";
    this.why = why;
    // One line the first time the mirror goes off, never one on every tick.
    if (was !== "off" && this.on) this.deps.note({ type: "firstmate_note", ...saidOf(why) });
    this.mirrors.clear();
  }

  private async stopAll(): Promise<void> {
    const mirrors = [...this.mirrors.values()];
    this.mirrors.clear();
    for (const mirror of mirrors) await this.deps.rex.kill(mirror.sessionId);
  }

  private async end(mirror: TaskMirror): Promise<void> {
    this.mirrors.delete(mirror.taskId);
    await this.deps.rex.kill(mirror.sessionId);
  }

  /** Start or keep one task's mirror. */
  private async follow(task: TaskRecord, sessions: { label: string; id: string }[]): Promise<void> {
    const label = rexMirrorLabel(task.id, task.key);
    let mirror = this.mirrors.get(task.id);
    if (!mirror) {
      const existing = sessions.find((session) => session.label === label);
      // A session the server already holds is adopted rather than duplicated,
      // so a restart of the app picks up the pane it left.
      const started = existing
        ? this.adopt(task, label, existing.id)
        : await this.start(task, label);
      if (!started) return;
      mirror = started;
      this.mirrors.set(task.id, mirror);
    }
    this.drawAppended(mirror, task);
    await this.forwardTyped(mirror);
    this.carryStatus(mirror, task);
  }

  private adopt(task: TaskRecord, label: string, sessionId: string): TaskMirror {
    const files = openMirrorFiles(this.deps.paths, task.id);
    const sessionFile = this.deps.transcriptOf(task)?.path ?? sessionFileOf(task);
    const drawn = drawWholeSession(task, sessionFile, files);
    return {
      taskId: task.id,
      key: task.key,
      label,
      sessionId,
      files,
      offset: 0,
      dialect: drawn.dialect,
      state: "idle",
      blocked: null,
      sessionFile,
    };
  }

  private async start(task: TaskRecord, label: string): Promise<TaskMirror | null> {
    const files = openMirrorFiles(this.deps.paths, task.id);
    const sessionFile = this.deps.transcriptOf(task)?.path ?? sessionFileOf(task);
    const drawn = drawWholeSession(task, sessionFile, files);
    const pane = this.deps.paneCommand(files);
    const answer = await this.deps.rex.newSession({
      label,
      command: pane.command,
      env: pane.env,
      // A task without a folder of its own has an empty one here, and rex needs a path.
      cwd: task.worktreeDir || process.cwd(),
    });
    if (!answer.ok) {
      this.deps.log?.(`[rex-mirror] rex refused a session for ${task.key}`);
      return null;
    }
    const sessionId = /"session_id"\s*:\s*"([^"]+)"/.exec(answer.stdout)?.[1] ?? null;
    if (!sessionId) {
      this.deps.log?.(`[rex-mirror] rex named no session for ${task.key}`);
      return null;
    }
    return {
      taskId: task.id,
      key: task.key,
      label,
      sessionId,
      files,
      offset: 0,
      dialect: drawn.dialect,
      state: "idle",
      blocked: null,
      sessionFile,
    };
  }

  /** Draw every line the crewmate's file gained since the last pass. */
  private drawAppended(mirror: TaskMirror, task: TaskRecord): void {
    const path = this.deps.transcriptOf(task)?.path ?? sessionFileOf(task);
    if (!path) return;
    if (mirror.sessionFile !== path) {
      // A resumed or new session: draw the whole thing again from its start.
      const drawn = drawWholeSession(task, path, mirror.files);
      mirror.sessionFile = path;
      mirror.offset = 0;
      mirror.dialect = drawn.dialect;
      return;
    }
    try {
      const read = readSessionDelta(path, mirror.offset, (entry) => {
        const lines = drawAppendedLine(JSON.stringify(entry));
        if (lines.length > 0) appendRender(mirror.files, `${lines.join("\n")}\n`);
      });
      mirror.offset += read.bytes;
    } catch {
      // A file that shrank or was replaced is drawn whole next pass.
      mirror.sessionFile = null;
    }
  }

  /** Forward each line a person typed into the pane, then empty the file. */
  private async forwardTyped(mirror: TaskMirror): Promise<void> {
    let typed: string;
    try {
      typed = readFileSync(mirror.files.typed, "utf8");
    } catch {
      return;
    }
    if (!typed.trim()) return;
    writeFileSync(mirror.files.typed, "", { mode: 0o600 });
    for (const line of typed.split("\n")) {
      const action = rexMirrorLineAction(line);
      if (action === "empty") continue;
      if (action === "interrupt") await this.deps.interrupt(mirror.taskId);
      else await this.deps.steer(mirror.taskId, line);
      appendRender(mirror.files, `${forwardedNote(line, action).join("\n")}\n`);
    }
  }

  /** Carry the task's own status into the pane, once per change. */
  private carryStatus(mirror: TaskMirror, task: TaskRecord): void {
    const card = this.deps.waitingCard(task.id);
    const blocked = card ? { kind: card.kind, message: card.title } : null;
    const state: RexMirrorState = stateOfTask(task, blocked);
    mirror.blocked = blocked;
    if (state === mirror.state) return;
    mirror.state = state;
    const report = statusReport(state, {
      blocked,
      why:
        state === "working"
          ? task.title
          : state === "done"
            ? m.rexMirrorClosed()
            : state === "error"
              ? m.rexMirrorTurnFailed()
              : undefined,
    });
    if (report) appendRender(mirror.files, report);
  }

  /** The task ids whose mirror files the app keeps, for a reset's sweep. */
  mirrorTaskIds(): string[] {
    return [...this.mirrors.keys()];
  }
}

export { mirrorFiles };
