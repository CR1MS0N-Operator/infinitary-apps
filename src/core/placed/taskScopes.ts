import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hostEnv } from "../hostEnv";
import { hostPlatform } from "../platform";
import { memoryMarginBytes } from "./resourceCapacity";

/**
 * A task's own memory scope on Linux (docs/linux-task-scopes.md): the
 * systemd user transient scope its shells and its Claude client run in,
 * with the two typed ceilings the captain chose, so a runaway task is held
 * inside its own scope, and ended there when memory must be freed at once,
 * instead of taking the whole app with it.
 *
 * `systemd-run --user --scope` makes the unit in the user manager's
 * `app.slice` and runs its payload there; `--scope` leaves no service
 * behind, and a program the app starts afterwards joins the unit by its own
 * process number in `cgroup.procs`, which the person's own account writes.
 *
 * The payload is a shell reading a pipe only this app holds. A task's scope
 * outlives the commands that started it, and nothing else in the app can
 * end it when the app dies: when the app ends, the writing end of that pipe
 * closes, the shell reads its end of stream and exits, and the unit ends
 * with its last program.
 */

/**
 * A task scope's ceilings in bytes: where the kernel throttles a task
 * (`MemoryHigh`) and where it refuses one past it (`MemoryMax`). The
 * captain's answer on the plan for these scopes, "Throttle, then stop".
 */
export type TaskScopeCaps = { highBytes: number; maxBytes: number };

/** What a task's scope came to at its close: stopped, unable to stop, or never made. */
export type ScopeEnd = "stopped" | "failed" | "none";

/**
 * The share of installed memory a task may grow into before the kernel
 * throttles it: a quarter, so a task that climbs is slowed while the app and
 * the person keep their room.
 */
const HIGH_SHARE = 0.25;

/**
 * The hard ceiling is the machine less the room the app keeps back
 * (`memoryMarginBytes`), and at least half the machine: a heavy run the load
 * line admitted (`docs/heavy-runs.md`) must fit inside the scope its task
 * runs in, and one that outgrows even that is the runaway the kernel ends
 * when memory must be freed at once (`docs/linux-task-scopes.md`, "The two
 * ceilings"). The half binds only on a machine of a gibibyte or less, where
 * that room alone would leave a task less than half of it.
 */
const MAX_SHARE = 0.5;

/** Where systemd's unified hierarchy is mounted; a systemd machine puts it here. */
const CGROUP_ROOT = "/sys/fs/cgroup";

/** How long a scope may take to appear before the task's work runs without it. */
const START_TIMEOUT_MS = 2_000;
/** How long a scope may take to go at the close before it is reported as left. */
const STOP_TIMEOUT_MS = 3_000;
const STEP_MS = 25;

/** Every task scope's unit name begins so, which names one in a systemd listing. */
export const TASK_SCOPE_PREFIX = "infinitary-task";

/**
 * The unit name of a task's scope: the task's own id, with every byte outside
 * systemd's unit-name alphabet escaped as systemd escapes it (`_` becomes
 * `\x5f`), so two task ids never share one scope and one id always names the
 * same unit.
 */
export function taskScopeUnit(taskId: string): string {
  const escaped = Array.from(taskId, (char) =>
    /[A-Za-z0-9-]/.test(char)
      ? char
      : Array.from(
          new TextEncoder().encode(char),
          (byte) => `\\x${byte.toString(16).padStart(2, "0")}`,
        ).join(""),
  ).join("");
  return `${TASK_SCOPE_PREFIX}-${escaped || "task"}.scope`;
}

/** Installed memory in bytes, from `/proc/meminfo`'s own total. */
export function totalMemoryBytes(meminfo: string): number | undefined {
  const line = /^MemTotal:\s+(\d+)\s*kB$/m.exec(meminfo);
  return line ? Number(line[1]) * 1024 : undefined;
}

/** The two ceilings for a machine with this much memory. */
export function taskScopeCaps(totalBytes: number): TaskScopeCaps {
  return {
    highBytes: Math.round(totalBytes * HIGH_SHARE),
    maxBytes: Math.round(
      Math.max(totalBytes * MAX_SHARE, totalBytes - memoryMarginBytes(totalBytes)),
    ),
  };
}

/** This process's cgroup path in the unified hierarchy, from `/proc/self/cgroup`. */
export function ownCgroupPath(file: string): string | undefined {
  for (const line of file.split("\n")) {
    const match = /^\d+::(\/.*)$/.exec(line.trim());
    if (match) return match[1];
  }
  return undefined;
}

/**
 * The folder of the user manager's `app.slice`, read from this process's own
 * cgroup line: `systemd-run --user --slice=app.slice` puts a transient unit
 * there whatever slice the app itself runs in. Absent, this process is in no
 * user manager of the usual shape, so no scope can be named.
 */
export function appSliceOf(ownCgroup: string | undefined, uid: number): string | undefined {
  if (!ownCgroup) return undefined;
  const slice = ownCgroup.indexOf("/app.slice/");
  if (slice >= 0) return `${ownCgroup.slice(0, slice)}/app.slice`;
  const manager = ownCgroup.indexOf(`/user@${uid}.service`);
  if (manager >= 0) return `${ownCgroup.slice(0, manager)}/user@${uid}.service/app.slice`;
  return undefined;
}

/** What this module reads and writes on the system, so a test can hand in its own. */
export type TaskScopesSystem = {
  meminfo: () => string;
  read: (path: string) => string;
  exists: (path: string) => boolean;
  write: (path: string, text: string) => void;
};

export type TaskScopesOptions = {
  /** The system it runs on (tests); absent reads this computer's. */
  platform?: NodeJS.Platform;
  /** The system's own commands (tests); absent runs them on this computer. */
  spawn?: typeof spawn;
  /** The files it reads and writes (tests); absent reads this computer's. */
  system?: Partial<TaskScopesSystem>;
  startTimeoutMs?: number;
  stopTimeoutMs?: number;
  log?: (line: string) => void;
};

/**
 * The scopes this app run made, one per task, and the close's way to end one.
 * A task's scope starts once, before its first program, and every program
 * after that joins it. No method here rejects: its callers are spawn paths and
 * a close, and neither may fail because a scope did.
 */
export class TaskScopes {
  /** Each task's scope, by task id, once it is up. */
  private readonly ready = new Map<string, string>();
  /** The scope a task's first program is waiting for. */
  private readonly starting = new Map<string, Promise<boolean>>();
  /** Each task's anchor, whose pipe holds its scope open. */
  private readonly anchors = new Map<string, ChildProcess>();
  /** What each task's scope came to, said in the log once. */
  private readonly noted = new Set<string>();
  private readonly system: TaskScopesSystem;
  private slice: string | null | undefined;

  constructor(private readonly options: TaskScopesOptions = {}) {
    this.system = {
      meminfo: () => readFileSync("/proc/meminfo", "utf8"),
      read: (path) => readFileSync(path, "utf8"),
      exists: existsSync,
      write: (path, text) => writeFileSync(path, text),
      ...options.system,
    };
  }

  /**
   * Starts the task's scope if it is not up, and answers whether programs can
   * be put in it. A computer with no user manager to ask, or a scope that did
   * not appear in time, answers false: its work then runs in the app's own
   * scope, as it did before this existed, and says so once in the log.
   */
  async start(owner: string): Promise<boolean> {
    try {
      return await this.startOnce(owner);
    } catch (caught) {
      // A task's command is never refused because its scope could not start.
      // i18n-exempt: a log line for developers, never drawn
      this.note(owner, `the memory scope could not start: ${messageOf(caught)}`);
      return false;
    }
  }

  private async startOnce(owner: string): Promise<boolean> {
    if (this.ready.has(owner)) return true;
    const running = this.starting.get(owner);
    if (running) return running;
    const started = this.make(owner).finally(() => {
      if (!this.ready.has(owner)) this.starting.delete(owner);
    });
    this.starting.set(owner, started);
    return started;
  }

  /**
   * Moves a program the app has just started into its task's scope, by its
   * own process number, which is the one the kernel reads. A scope that was
   * collected under a live task (its anchor ended) is started again once.
   */
  async place(owner: string, pid: number): Promise<boolean> {
    try {
      if (!(await this.start(owner))) return false;
      if (this.put(owner, pid)) return true;
      // Its unit was collected under this task after it was read as up.
      this.forget(owner);
      if (!(await this.start(owner))) return false;
      return this.put(owner, pid);
    } catch (caught) {
      // A spawn path calls this without waiting for it, so it answers no rather
      // than rejecting into the app's handlers.
      // i18n-exempt: a log line for developers, never drawn
      this.note(owner, `a program did not join its task's scope: ${messageOf(caught)}`);
      return false;
    }
  }

  /**
   * Ends the task's scope at its close, whatever it still holds, and says how
   * that went. A task whose scope this run never made is still stopped when
   * the unit named for it is there: a scope outlives the app run that made it,
   * and the task's close is where it goes.
   */
  async end(owner: string): Promise<ScopeEnd> {
    try {
      return await this.endScope(owner);
    } catch (caught) {
      // The close reads this answer, and one that threw would fail the whole
      // sweep: a scope it could not end is a scope left, nothing more.
      // i18n-exempt: a log line for developers, never drawn
      this.note(owner, `the memory scope could not be ended: ${messageOf(caught)}`);
      return "failed";
    }
  }

  private async endScope(owner: string): Promise<ScopeEnd> {
    const path = this.scopePath(owner);
    if (!path || !this.system.exists(path)) {
      this.forget(owner);
      return "none";
    }
    const unit = taskScopeUnit(owner);
    try {
      // The kernel's own end for a whole cgroup: every program inside at once,
      // without reading the task's process numbers and signalling them one by
      // one, which a program that forked again would outrun.
      this.system.write(join(path, "cgroup.kill"), "1");
    } catch (caught) {
      // No kernel before 5.14 has a whole-cgroup end to write, and the user
      // manager's own stop ends the same scope there, so the file being absent
      // is not a scope left behind. Any other refusal is.
      if (!missesTheFile(caught)) {
        // i18n-exempt: a log line for developers, never drawn
        this.note(
          owner,
          `the memory scope ${unit} did not take the kernel's end: ${messageOf(caught)}`,
        );
        return "failed";
      }
      if (!(await this.stopUnit(unit, owner))) return "failed";
    }
    const gone = await this.waitGone(path);
    if (gone) this.forget(owner);
    return gone ? "stopped" : "failed";
  }

  /**
   * The user manager's own end for the scope, where the kernel has no end for
   * a whole cgroup: it runs on every systemd version, and `--collect` leaves
   * no unit behind.
   */
  private async stopUnit(unit: string, owner: string): Promise<boolean> {
    try {
      const child = (this.options.spawn ?? spawn)("systemctl", ["--user", "stop", unit], {
        env: hostEnv(),
        stdio: "ignore",
        windowsHide: true,
      });
      const code = await new Promise<number | null>((resolve) => {
        // A user manager that never answers must not hold the close's sweep:
        // the scope's own folder says whether it went once the wait is over.
        const timer = setTimeout(
          () => resolve(null),
          this.options.stopTimeoutMs ?? STOP_TIMEOUT_MS,
        );
        timer.unref?.();
        child.once("exit", (exit) => {
          clearTimeout(timer);
          resolve(exit);
        });
        child.once("error", () => {
          clearTimeout(timer);
          resolve(null);
        });
      });
      if (code === 0) return true;
      // i18n-exempt: a log line for developers, never drawn
      this.note(
        owner,
        `the memory scope ${unit} did not stop: systemctl answered ${code ?? "nothing"}`,
      );
      return false;
    } catch (caught) {
      // i18n-exempt: a log line for developers, never drawn
      this.note(owner, `the memory scope ${unit} did not stop: ${messageOf(caught)}`);
      return false;
    }
  }

  private async make(owner: string): Promise<boolean> {
    if ((this.options.platform ?? hostPlatform()) !== "linux") return false;
    const unit = taskScopeUnit(owner);
    const path = this.scopePath(owner);
    if (!path) return false;
    let caps: TaskScopeCaps;
    try {
      const total = totalMemoryBytes(this.system.meminfo());
      if (total === undefined) return false;
      caps = taskScopeCaps(total);
    } catch (caught) {
      // i18n-exempt: a log line for developers, never drawn
      this.note(owner, `a memory scope needs this computer's memory: ${messageOf(caught)}`);
      return false;
    }
    let child: ChildProcess;
    let said = "";
    try {
      child = (this.options.spawn ?? spawn)(
        "systemd-run",
        [
          "--user",
          "--scope",
          "--collect",
          "--quiet",
          `--unit=${unit}`,
          "--slice=app.slice",
          "-p",
          `MemoryHigh=${caps.highBytes}`,
          "-p",
          `MemoryMax=${caps.maxBytes}`,
          "--",
          "/bin/sh",
        ],
        {
          env: hostEnv(),
          // Its own group: the app's quit kills the app's own children, and this
          // payload may end only through the pipe it reads.
          detached: true,
          // It reads the pipe and writes nothing; its own words say why it could
          // not make the unit.
          stdio: ["pipe", "ignore", "pipe"],
          windowsHide: true,
        },
      );
    } catch (caught) {
      // i18n-exempt: a log line for developers, never drawn
      this.note(owner, `the memory scope could not start: ${messageOf(caught)}`);
      return false;
    }
    // The app's own end is what ends its tasks' scopes, so the anchor and its
    // pipes never hold the app's loop open: only the pipe closing ends it.
    (child as ChildProcess & { unref?: () => void }).unref?.();
    releaseLoop(child.stdin);
    releaseLoop(child.stderr);
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (data: string) => {
      said = (said + data).slice(-500);
    });
    // A pipe the app no longer writes to must never raise on the app's side.
    child.stdin?.on("error", () => undefined);
    const exited = new Promise<void>((resolve) => {
      child.once("exit", () => resolve());
      child.once("error", () => resolve());
    });
    if (!(await this.waitUp(path, exited))) {
      child.stdin?.destroy();
      // i18n-exempt: a log line for developers, never drawn
      this.note(
        owner,
        `the memory scope ${unit} did not start${said.trim() ? `: ${said.trim()}` : ""}; its work runs in the app's scope`,
      );
      return false;
    }
    this.anchors.set(owner, child);
    this.ready.set(owner, path);
    return true;
  }

  /** Writes the program's number where the kernel reads a cgroup's members. */
  private put(owner: string, pid: number): boolean {
    const path = this.ready.get(owner);
    if (!path) return false;
    try {
      this.system.write(join(path, "cgroup.procs"), String(pid));
      return true;
    } catch (caught) {
      // A program that ended before its number was written has nothing left to
      // count: a quick command is done in the moment it takes to join.
      if (!this.system.exists(join("/proc", String(pid)))) return true;
      // i18n-exempt: a log line for developers, never drawn
      this.note(owner, `a program did not join ${taskScopeUnit(owner)}: ${messageOf(caught)}`);
      return false;
    }
  }

  private forget(owner: string): void {
    this.ready.delete(owner);
    this.anchors.get(owner)?.stdin?.destroy();
    this.anchors.delete(owner);
    this.starting.delete(owner);
  }

  /**
   * Waits for the unit's own folder to appear, or for `systemd-run` itself to
   * end: a command that could not make the unit (no user manager to ask)
   * answers at once rather than at the end of the wait.
   */
  private async waitUp(path: string, exited: Promise<void>): Promise<boolean> {
    let ended = false;
    void exited.then(() => {
      ended = true;
    });
    const until = Date.now() + (this.options.startTimeoutMs ?? START_TIMEOUT_MS);
    for (;;) {
      if (this.system.exists(path)) return true;
      if (ended || Date.now() >= until) return false;
      await new Promise((resolve) => setTimeout(resolve, STEP_MS));
    }
  }

  private async waitGone(path: string): Promise<boolean> {
    const until = Date.now() + (this.options.stopTimeoutMs ?? STOP_TIMEOUT_MS);
    while (this.system.exists(path)) {
      if (Date.now() >= until) return false;
      await new Promise((resolve) => setTimeout(resolve, STEP_MS));
    }
    return true;
  }

  /** The folder of this task's unit, where the user manager puts it. */
  private scopePath(owner: string): string | undefined {
    if ((this.options.platform ?? hostPlatform()) !== "linux") return undefined;
    if (this.slice === undefined) {
      try {
        this.slice =
          appSliceOf(
            ownCgroupPath(this.system.read("/proc/self/cgroup")),
            process.getuid?.() ?? 0,
          ) ?? null;
      } catch {
        this.slice = null;
      }
    }
    return this.slice === null ? undefined : join(CGROUP_ROOT, this.slice, taskScopeUnit(owner));
  }

  private note(owner: string, line: string): void {
    if (this.noted.has(owner)) return;
    this.noted.add(owner);
    this.options.log?.(line);
  }
}

function messageOf(caught: unknown): string {
  return caught instanceof Error ? caught.message : String(caught);
}

/** Whether a write failed because the file is not there, which an older kernel's cgroup says. */
function missesTheFile(caught: unknown): boolean {
  return (
    typeof caught === "object" &&
    caught !== null &&
    (caught as { code?: unknown }).code === "ENOENT"
  );
}

/** Keeps one of the anchor's pipes from holding the app's loop open, while staying open itself. */
function releaseLoop(stream: NodeJS.WritableStream | NodeJS.ReadableStream | null): void {
  (stream as { unref?: () => void } | null)?.unref?.();
}

/** This computer's task scopes, logging to the app's console. */
export function taskScopesAt(): TaskScopes {
  return new TaskScopes({ log: (line) => console.warn(`[task-scope] ${line}`) });
}

/** A task's own memory scope, as the spawners and the close read it. */
export type TaskScopeSeam = Pick<TaskScopes, "start" | "place">;
