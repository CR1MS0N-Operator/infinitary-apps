import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { JobManager } from "../jobs/jobManager";
import { openInMemoryDatabase } from "../storage/db";
import { sweepLeftovers } from "../tasks/leftoverPrograms";
import { TaskScopes, taskScopeCaps, taskScopeUnit, totalMemoryBytes } from "./taskScopes";

/**
 * The live proof of the recorded scenarios, against the real systemd user
 * manager of a Linux computer.
 *
 * OPT-IN ONLY (`INFINITARY_TASK_SCOPES_LIVE=1`), never in CI: it makes real
 * transient scopes on the computer it runs on, holds one at a small ceiling for
 * twenty seconds, and takes about a minute. A computer without a user systemd
 * manager reports no scope at all, which reads as a failure here and is the
 * app's own answer on such a computer, so the reading is only meaningful where
 * `systemctl --user is-system-running` answers something but unknown.
 */
const LIVE = process.env.INFINITARY_TASK_SCOPES_LIVE === "1";
const PAGE = 4096;
// One tag per run, so an interrupted or parallel proof cannot share a task's unit.
const RUN = `scope-proof-${process.pid}`;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function systemctl(...args: string[]): string {
  try {
    return execFileSync("systemctl", ["--user", ...args], {
      encoding: "utf8",
      timeout: 15_000,
      // A scope already gone is an answer the test reads, never a line in the log.
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (caught) {
    return `FAILED ${String(caught)}`;
  }
}

async function until(read: () => boolean, ms = 10_000): Promise<boolean> {
  for (const started = Date.now(); Date.now() - started < ms; await sleep(50)) {
    if (read()) return true;
  }
  return false;
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function sliceOfThisProcess(): string {
  return execFileSync(
    "/bin/sh",
    ["-c", "sed -n 's|^0::\\(.*/app.slice\\)/.*|\\1|p' /proc/self/cgroup"],
    { encoding: "utf8" },
  ).trim();
}

function counted(text: string, key: string): number {
  return Number(new RegExp(`^${key} (\\d+)$`, "m").exec(text)?.[1] ?? -1);
}

describe.skipIf(!LIVE)("live: task-scope-caps", () => {
  it("runs a task's command inside its own capped unit, not the app's", async () => {
    const dir = scratchDir("scope-proof-caps-");
    const pidFile = join(dir, "pid");
    const cgroupFile = join(dir, "cgroup");
    const scopes = new TaskScopes({ log: (line) => console.log(`[scope] ${line}`) });
    const jobs = new JobManager({ db: openInMemoryDatabase(), onExit: () => undefined, scopes });
    const unit = taskScopeUnit(`${RUN}-caps`);
    try {
      const outcome = await jobs.run({
        ownerId: `${RUN}-caps`,
        command: `echo $$ > '${pidFile}'; cat /proc/self/cgroup > '${cgroupFile}'; sleep 30`,
        cwd: "/tmp",
        background: true,
      });
      console.log("outcome", outcome.kind);
      expect(await until(() => existsSync(cgroupFile))).toBe(true);
      const pid = Number(readFileSync(pidFile, "utf8").trim());
      // Read live: the command's own shell as it is once its caller heard from it.
      const own = readFileSync(`/proc/${pid}/cgroup`, "utf8").trim().replace(/^0::/, "");
      const caps = taskScopeCaps(totalMemoryBytes(readFileSync("/proc/meminfo", "utf8")) ?? 0);
      const shown = systemctl(
        "show",
        unit,
        "-p",
        "MemoryHigh",
        "-p",
        "MemoryMax",
        "-p",
        "MemoryCurrent",
        "-p",
        "MemoryPeak",
        "-p",
        "LoadState",
      );
      const folder = `/sys/fs/cgroup${own}`;
      const files = {
        high: readFileSync(`${folder}/memory.high`, "utf8").trim(),
        max: readFileSync(`${folder}/memory.max`, "utf8").trim(),
        procs: readFileSync(`${folder}/cgroup.procs`, "utf8").trim(),
      };
      console.log(`terminals own pid ${pid}, its cgroup ${own}`);
      console.log(shown.trim().replaceAll("\n", " | "));
      console.log(`computed high ${caps.highBytes} max ${caps.maxBytes}`);
      console.log("cgroup files", files);
      console.log("systemctl is-active", systemctl("is-active", unit).trim());
      expect(own).toContain(`/${unit}`);
      expect(own).not.toContain("app-infinitary");
      expect(files.procs.split("\n")).toContain(String(pid));
      // systemd keeps a ceiling in whole pages of this machine's memory.
      expect(Math.abs(Number(files.high) - caps.highBytes)).toBeLessThanOrEqual(PAGE);
      expect(Math.abs(Number(files.max) - caps.maxBytes)).toBeLessThanOrEqual(PAGE);
      // The unit's own report and the kernel's file round the same ceiling
      // differently: systemd up to a page, the kernel down to one.
      const reported = (name: string) => Number(new RegExp(`${name}=(\\d+)`).exec(shown)?.[1]);
      expect(Math.abs(reported("MemoryHigh") - Number(files.high))).toBeLessThanOrEqual(PAGE);
      expect(Math.abs(reported("MemoryMax") - Number(files.max))).toBeLessThanOrEqual(PAGE);
    } finally {
      console.log("at the close:", await scopes.end(`${RUN}-caps`));
      console.log("after the close:", systemctl("is-active", unit).trim());
    }
  }, 90_000);
});

describe.skipIf(!LIVE)("live: runaway-stays-in-its-scope", () => {
  it("holds a runaway inside its own walls and leaves the program outside running", async () => {
    // Its own name, so an interrupted earlier proof cannot be this one's unit.
    const unit = `infinitary-task-${RUN}-runaway.scope`;
    const folder = `/sys/fs/cgroup${sliceOfThisProcess()}/${unit}`;
    systemctl("stop", unit);
    // A small stand-in for a task's own walls, so this machine is never short.
    const anchor = spawn(
      "systemd-run",
      [
        "--user",
        "--scope",
        "--collect",
        "--quiet",
        `--unit=${unit}`,
        "--slice=app.slice",
        "-p",
        "MemoryHigh=64M",
        "-p",
        // A small stand-in for a task's own walls: a ceiling two MiB above the
        // throttle, so this machine is never short and the reading is the cap.
        "MemoryMax=66M",
        "--",
        "/bin/sh",
      ],
      { detached: true, stdio: ["pipe", "ignore", "inherit"] },
    );
    anchor.stdin.on("error", () => undefined);
    const outside = spawn("/bin/sh", ["-c", "while true; do sleep 1; done"], { stdio: "ignore" });
    let hog: ReturnType<typeof spawn> | undefined;
    try {
      expect(await until(() => existsSync(folder), 10_000)).toBe(true);
      // Written, not merely asked for: the pages are charged as each chunk is built.
      hog = spawn(
        "python3",
        ["-c", "x = []\nwhile True:\n    x.append(bytearray(16 * 1024 * 1024))"],
        { stdio: "ignore" },
      );
      // The way the app puts a program in a task's scope: by its own number.
      writeFileSync(`${folder}/cgroup.procs`, String(hog.pid));
      console.log("hog", hog.pid, "in", readFileSync(`/proc/${hog.pid}/cgroup`, "utf8").trim());
      console.log(
        "outside",
        outside.pid,
        "in",
        readFileSync(`/proc/${outside.pid}/cgroup`, "utf8").trim(),
      );
      console.log("caps", {
        high: readFileSync(`${folder}/memory.high`, "utf8").trim(),
        max: readFileSync(`${folder}/memory.max`, "utf8").trim(),
      });
      // Twenty seconds of a program that never stops asking for more: this
      // kernel holds such a group at its ceiling instead of ending it.
      await sleep(20_000);
      const ceiling = Number(readFileSync(`${folder}/memory.max`, "utf8").trim());
      const peak = Number(readFileSync(`${folder}/memory.peak`, "utf8").trim());
      const events = readFileSync(`${folder}/memory.events`, "utf8");
      const held = hog.exitCode === null && hog.signalCode === null;
      console.log("still inside its scope and running", held, {
        cgroup: readFileSync(`/proc/${hog.pid}/cgroup`, "utf8").trim(),
      });
      console.log("memory.peak", peak, "ceiling", ceiling);
      console.log("memory.events", events.trim().split("\n"));
      console.log("outside alive", alive(outside.pid ?? 0));
      // The app's own stand-in still answers a command while the hog is pinned.
      console.log(
        "the app still runs commands:",
        execFileSync("/bin/sh", ["-c", "echo ok"], { encoding: "utf8", timeout: 15_000 }).trim(),
      );
      expect(held).toBe(true);
      expect(readFileSync(`/proc/${hog.pid}/cgroup`, "utf8")).toContain(unit);
      expect(peak).toBeLessThanOrEqual(ceiling);
      expect(counted(events, "high") + counted(events, "max")).toBeGreaterThan(0);
      expect(alive(outside.pid ?? 0)).toBe(true);
    } finally {
      if (hog?.pid && alive(hog.pid)) hog.kill("SIGKILL");
      outside.kill("SIGKILL");
      anchor.stdin.destroy();
      await until(() => !existsSync(folder), 10_000);
    }
  }, 120_000);
});

describe.skipIf(!LIVE)("live: close-stops-the-scope", () => {
  it("ends the task's scope with what it holds, and leaves another task's alone", async () => {
    const dir = scratchDir("scope-proof-close-");
    const scopes = new TaskScopes({ log: (line) => console.log(`[scope] ${line}`) });
    const jobs = new JobManager({ db: openInMemoryDatabase(), onExit: () => undefined, scopes });
    const started = async (task: string) => {
      const file = join(dir, `${task}.pid`);
      const outcome = await jobs.run({
        ownerId: task,
        command: `echo $$ > '${file}'; sleep 120`,
        cwd: "/tmp",
        background: true,
      });
      console.log(task, "outcome", outcome.kind);
      expect(await until(() => existsSync(file), 15_000)).toBe(true);
      return Number(readFileSync(file, "utf8").trim());
    };
    const closing = await started(`${RUN}-close`);
    const other = await started(`${RUN}-other`);
    try {
      const report = await sweepLeftovers({
        taskFolder: scratchDir("scope-proof-close-task-"),
        folders: [],
        endScope: () => scopes.end(`${RUN}-close`),
      });
      console.log("close report", JSON.stringify(report));
      console.log(
        "closing unit",
        systemctl("is-active", taskScopeUnit(`${RUN}-close`)).trim(),
        "other unit",
        systemctl("is-active", taskScopeUnit(`${RUN}-other`)).trim(),
      );
      console.log("closing program alive", alive(closing), "other program alive", alive(other));
      expect(report.scope).toBe("stopped");
      expect(systemctl("is-active", taskScopeUnit(`${RUN}-close`)).trim()).not.toBe("active");
      expect(alive(closing)).toBe(false);
      expect(alive(other)).toBe(true);
    } finally {
      await scopes.end(`${RUN}-close`);
      await scopes.end(`${RUN}-other`);
    }
  }, 120_000);
});

describe.skipIf(!LIVE)("live: other-platforms-unchanged", () => {
  it("makes no scope on a Mac or a Windows machine, and a command answers as before", async () => {
    for (const platform of ["darwin", "win32"] as const) {
      const scopes = new TaskScopes({ platform, log: (line) => console.log(`[scope] ${line}`) });
      const jobs = new JobManager({ db: openInMemoryDatabase(), onExit: () => undefined, scopes });
      const outcome = await jobs.run({
        ownerId: `${RUN}-mac`,
        command: "echo hello",
        cwd: "/tmp",
      });
      const units = systemctl("list-units", "--all", taskScopeUnit(`${RUN}-mac`), "--no-legend");
      console.log(platform, JSON.stringify(outcome), "units:", JSON.stringify(units.trim()));
      expect(outcome).toEqual({ kind: "done", exitCode: 0, output: "hello" });
      expect(await scopes.end(`${RUN}-mac`)).toBe("none");
      expect(units.trim()).toBe("");
    }
  }, 60_000);
});
