import type { ChildProcess, spawn as spawnNode } from "node:child_process";
import { EventEmitter } from "node:events";
import { dirname } from "node:path";
import { describe, expect, it } from "vitest";
import {
  appSliceOf,
  ownCgroupPath,
  TaskScopes,
  type TaskScopesSystem,
  taskScopeCaps,
  taskScopeUnit,
  totalMemoryBytes,
} from "./taskScopes";

// The approved plan for Linux task scopes, part 2, decided on its own card:
// "Throttle, then stop — MemoryHigh plus a larger MemoryMax ceiling". Every
// reading below is this Linux host's own, taken from the machine the scope was
// proved on, so the ceilings are the ones a person's task would really get.
const MEMINFO = `MemTotal:       32711232 kB
MemFree:          968212 kB
MemAvailable:   10833092 kB`;
const TOTAL_BYTES = 33496301568;
const CGROUP =
  "0::/user.slice/user-1000.slice/user@1000.service/app.slice/app-infinitary-1165415.scope";
const APP_SLICE = "/sys/fs/cgroup/user.slice/user-1000.slice/user@1000.service/app.slice";

type FakeSystem = TaskScopesSystem & {
  paths: Set<string>;
  writes: { path: string; text: string }[];
};

/** What this computer answers, with the unit's own folder made or refused as the test says. */
function systemOf(options: { exists?: boolean } = {}): FakeSystem {
  const paths = new Set<string>();
  if (options.exists) paths.add(`${APP_SLICE}/${taskScopeUnit("INA2-93")}`);
  const writes: { path: string; text: string }[] = [];
  return {
    paths,
    writes,
    meminfo: () => MEMINFO,
    read: (path) => (path === "/proc/self/cgroup" ? CGROUP : ""),
    // A program the test speaks of is running unless it says otherwise.
    exists: (path) => paths.has(path) || /^\/proc\/\d+$/.test(path),
    write: (path, text) => {
      writes.push({ path, text });
      // The kernel's own end takes the folder with it, which the close waits for.
      if (basename(path) === "cgroup.kill") paths.delete(dirname(path));
    },
  };
}

function basename(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** A stand-in `systemd-run`: it records what it was asked and makes the unit's folder, or not. */
function runnerOf(
  system: FakeSystem,
  options: { makes: boolean } = { makes: true },
): { spawn: typeof spawnNode; calls: string[][] } {
  const calls: string[][] = [];
  const stdin = Object.assign(new EventEmitter(), { destroy: () => undefined });
  const stderr = Object.assign(new EventEmitter(), { setEncoding: () => undefined });
  const child = Object.assign(new EventEmitter(), { stdin, stderr }) as unknown as ChildProcess;
  const spawn = ((file: string, args: string[]) => {
    calls.push([file, ...args]);
    if (!options.makes) setImmediate(() => child.emit("exit", 1, null));
    else system.paths.add(`${APP_SLICE}/${taskScopeUnit("INA2-93")}`);
    return child;
  }) as unknown as typeof spawnNode;
  return { spawn, calls };
}

describe("a task's own memory scope", () => {
  it("names one unit for one task's id, and never two tasks' ids in one", () => {
    expect(taskScopeUnit("INA2-93")).toBe("infinitary-task-INA2-93.scope");
    // `_` is outside systemd's unit-name alphabet, so it takes systemd's own escape.
    expect(taskScopeUnit("ina2_93")).toBe("infinitary-task-ina2\\x5f93.scope");
  });

  // The rule the whole isolation rests on, over every non-empty id of six
  // characters or fewer drawn from the alphabet that matters to systemd's
  // escapes: a unit name decodes back to exactly the id it was made from.
  // systemd decodes a unit name one way, so no two task ids can share a scope.
  it("names a scope no other task's id decodes to, over every short id", () => {
    const alphabet = ["a", "_", "\\", "x", "5", "f"];
    const decode = (unit: string): string => {
      const escaped = unit.slice("infinitary-task-".length, unit.length - ".scope".length);
      const bytes: number[] = [];
      for (let at = 0; at < escaped.length; at += 1) {
        const hex = /^\\x([0-9a-f]{2})/.exec(escaped.slice(at))?.[1];
        if (hex !== undefined) {
          bytes.push(Number.parseInt(hex, 16));
          at += 3;
        } else bytes.push(escaped.charCodeAt(at));
      }
      return Buffer.from(bytes).toString("utf8");
    };
    const ids = [""];
    for (let length = 1; length <= 6; length += 1) {
      for (const head of ids.filter((id) => id.length === length - 1))
        for (const char of alphabet) ids.push(head + char);
    }
    const shared = new Map<string, string>();
    for (const id of ids.filter((id) => id.length > 0)) {
      const unit = taskScopeUnit(id);
      expect(decode(unit), `the unit named for ${JSON.stringify(id)}`).toBe(id);
      expect(shared.get(unit), `the unit named for ${JSON.stringify(id)}`).toBe(undefined);
      shared.set(unit, id);
    }
  });

  it("takes its two ceilings from the machine's own memory", () => {
    expect(totalMemoryBytes(MEMINFO)).toBe(TOTAL_BYTES);
    // A quarter to throttle at, and to stop at all of it but the room the app
    // keeps back: this machine's own numbers.
    expect(taskScopeCaps(TOTAL_BYTES)).toEqual({
      highBytes: 8374075392,
      maxBytes: 30146671411,
    });
    // A 2 GiB machine: a quarter to throttle at, all but the 512 MiB margin to stop at.
    expect(taskScopeCaps(2147483648)).toEqual({ highBytes: 536870912, maxBytes: 1610612736 });
    // A 512 MiB machine, where the margin alone is the whole of it and would
    // leave a task nothing, so half is the ceiling.
    expect(taskScopeCaps(536870912)).toEqual({ highBytes: 134217728, maxBytes: 268435456 });
  });

  it("finds the user manager's own slice from the app's cgroup line", () => {
    expect(ownCgroupPath(CGROUP)).toBe(
      "/user.slice/user-1000.slice/user@1000.service/app.slice/app-infinitary-1165415.scope",
    );
    expect(appSliceOf(ownCgroupPath(CGROUP), 1000)).toBe(
      "/user.slice/user-1000.slice/user@1000.service/app.slice",
    );
    // An app in another of the manager's slices still names its `app.slice`.
    expect(
      appSliceOf("/user.slice/user-1000.slice/user@1000.service/background.slice/x.scope", 1000),
    ).toBe("/user.slice/user-1000.slice/user@1000.service/app.slice");
    // No user manager of the usual shape: no scope can be named, so none is made.
    expect(appSliceOf("/", 1000)).toBeUndefined();
    expect(appSliceOf(undefined, 1000)).toBeUndefined();
  });

  it("starts the task's scope with its two caps, and puts the program in it", async () => {
    const system = systemOf();
    const runner = runnerOf(system);
    const scopes = new TaskScopes({ platform: "linux", system, spawn: runner.spawn });

    expect(await scopes.start("INA2-93")).toBe(true);
    expect(runner.calls).toEqual([
      [
        "systemd-run",
        "--user",
        "--scope",
        "--collect",
        "--quiet",
        "--unit=infinitary-task-INA2-93.scope",
        "--slice=app.slice",
        "-p",
        "MemoryHigh=8374075392",
        "-p",
        "MemoryMax=30146671411",
        "--",
        "/bin/sh",
      ],
    ]);
    expect(await scopes.place("INA2-93", 4242)).toBe(true);
    expect(system.writes).toEqual([
      { path: `${APP_SLICE}/infinitary-task-INA2-93.scope/cgroup.procs`, text: "4242" },
    ]);
  });

  it("ends the task's scope with the kernel's own end, and says so", async () => {
    const system = systemOf({ exists: true });
    const scopes = new TaskScopes({ platform: "linux", system, spawn: runnerOf(system).spawn });

    expect(await scopes.end("INA2-93")).toBe("stopped");
    expect(system.writes).toEqual([
      { path: `${APP_SLICE}/infinitary-task-INA2-93.scope/cgroup.kill`, text: "1" },
    ]);
  });

  it("says a scope it could not end, so the close can tell the person", async () => {
    const system = systemOf({ exists: true });
    system.write = () => {
      throw new Error("Read-only file system");
    };
    const lines: string[] = [];
    const scopes = new TaskScopes({
      platform: "linux",
      system,
      spawn: runnerOf(system).spawn,
      log: (line) => lines.push(line),
    });

    expect(await scopes.end("INA2-93")).toBe("failed");
    expect(lines).toEqual([
      "the memory scope infinitary-task-INA2-93.scope did not take the kernel's end: Read-only file system",
    ]);
  });

  // No kernel before 5.14 has a whole-cgroup end, and the machines that host a
  // long-lived app are the ones an old kernel runs on, so the close must still
  // end the scope there rather than report it left.
  it("ends the task's scope through the user manager where the kernel has no whole-cgroup end", async () => {
    const system = systemOf({ exists: true });
    const writes = system.write.bind(system);
    system.write = (path, text) => {
      if (basename(path) === "cgroup.kill")
        throw Object.assign(new Error(`ENOENT: no such file or directory, open '${path}'`), {
          code: "ENOENT",
        });
      writes(path, text);
    };
    const unit = `${APP_SLICE}/${taskScopeUnit("INA2-93")}`;
    const calls: string[][] = [];
    const spawn = ((file: string, args: string[]) => {
      calls.push([file, ...args]);
      const child = new EventEmitter() as unknown as ChildProcess;
      // The user manager's stop ends the unit and takes its folder with it.
      setImmediate(() => {
        system.paths.delete(unit);
        child.emit("exit", 0, null);
      });
      return child;
    }) as unknown as typeof spawnNode;
    const lines: string[] = [];
    const scopes = new TaskScopes({
      platform: "linux",
      system,
      spawn,
      log: (line) => lines.push(line),
    });

    expect(await scopes.end("INA2-93")).toBe("stopped");
    expect(calls).toEqual([["systemctl", "--user", "stop", "infinitary-task-INA2-93.scope"]]);
    // Ending it that way is the normal path on such a kernel, not something to say.
    expect(lines).toEqual([]);
  });

  it("says a scope the user manager could not stop", async () => {
    const system = systemOf({ exists: true });
    system.write = () => {
      throw Object.assign(new Error("ENOENT: no such file or directory"), { code: "ENOENT" });
    };
    const spawn = (() => {
      const child = new EventEmitter() as unknown as ChildProcess;
      setImmediate(() => child.emit("exit", 5, null));
      return child;
    }) as unknown as typeof spawnNode;
    const lines: string[] = [];
    const scopes = new TaskScopes({
      platform: "linux",
      system,
      spawn,
      log: (line) => lines.push(line),
    });

    expect(await scopes.end("INA2-93")).toBe("failed");
    expect(lines).toEqual([
      "the memory scope infinitary-task-INA2-93.scope did not stop: systemctl answered 5",
    ]);
  });

  it("does not hold the close on a user manager that never answers", async () => {
    const system = systemOf({ exists: true });
    system.write = () => {
      throw Object.assign(new Error("ENOENT: no such file or directory"), { code: "ENOENT" });
    };
    const spawn = (() =>
      new EventEmitter() as unknown as ChildProcess) as unknown as typeof spawnNode;
    const lines: string[] = [];
    const scopes = new TaskScopes({
      platform: "linux",
      system,
      spawn,
      stopTimeoutMs: 100,
      log: (line) => lines.push(line),
    });

    expect(await scopes.end("INA2-93")).toBe("failed");
    expect(lines).toEqual([
      "the memory scope infinitary-task-INA2-93.scope did not stop: systemctl answered nothing",
    ]);
  });

  it("answers no scope for a task that never made one", async () => {
    const system = systemOf();
    const scopes = new TaskScopes({ platform: "linux", system, spawn: runnerOf(system).spawn });

    expect(await scopes.end("INA2-93")).toBe("none");
    expect(system.writes).toEqual([]);
  });

  it("starts nothing on another platform: a Mac's and a Windows task run as before", async () => {
    for (const platform of ["darwin", "win32"] as const) {
      const system = systemOf();
      const runner = runnerOf(system);
      const scopes = new TaskScopes({ platform, system, spawn: runner.spawn });

      expect(await scopes.start("INA2-93")).toBe(false);
      expect(await scopes.place("INA2-93", 4242)).toBe(false);
      expect(await scopes.end("INA2-93")).toBe("none");
      expect(runner.calls).toEqual([]);
      expect(system.writes).toEqual([]);
    }
  });

  it("runs a task's work in the app's scope, saying so once, when no scope appeared", async () => {
    const system = systemOf();
    const runner = runnerOf(system, { makes: false });
    const lines: string[] = [];
    const scopes = new TaskScopes({
      platform: "linux",
      system,
      spawn: runner.spawn,
      log: (line) => lines.push(line),
    });

    expect(await scopes.start("INA2-93")).toBe(false);
    expect(await scopes.place("INA2-93", 4242)).toBe(false);
    // Its work went on unscoped either way, and the person reads one line, not one per command.
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("did not start");
    expect(await scopes.start("INA2-93")).toBe(false);
    expect(lines).toHaveLength(1);
  });

  it("does not call a program that ended before its number was written a failure", async () => {
    const system = systemOf({ exists: true });
    const runner = runnerOf(system);
    const lines: string[] = [];
    const ordinary = system.exists;
    system.write = () => {
      throw new Error("No such process");
    };
    system.exists = (path) => (path.startsWith("/proc/") ? false : ordinary(path));
    const scopes = new TaskScopes({
      platform: "linux",
      system,
      spawn: runner.spawn,
      log: (line) => lines.push(line),
    });

    // A quick command is over before the app has written its number anywhere.
    expect(await scopes.place("INA2-93", 4242)).toBe(true);
    expect(lines).toEqual([]);
  });

  it("makes the scope again when its unit was collected under a live task", async () => {
    const system = systemOf();
    const runner = runnerOf(system);
    let refused = true;
    const write = system.write;
    system.write = (path, text) => {
      if (path.endsWith("cgroup.procs") && refused) {
        refused = false;
        throw new Error("No such file or directory");
      }
      write(path, text);
    };
    const scopes = new TaskScopes({ platform: "linux", system, spawn: runner.spawn });

    expect(await scopes.place("INA2-93", 4242)).toBe(true);
    expect(runner.calls).toHaveLength(2);
    expect(system.writes.at(-1)).toEqual({
      path: `${APP_SLICE}/infinitary-task-INA2-93.scope/cgroup.procs`,
      text: "4242",
    });
  });
});
