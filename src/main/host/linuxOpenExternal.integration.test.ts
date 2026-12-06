import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as m from "@shared/i18n/messages.generated";
import { afterEach, describe, expect, it } from "vitest";
import { openExternalOnLinux } from "./linuxOpenExternal";

// Intent: issue #616 (INF-9630) - on Linux, Electron's shell.openExternal
// resolves even when xdg-open exits 3 ("no method available") or is missing.
// openExternalOnLinux runs xdg-open via hostEnv() and rejects with a catalog
// message on missing binary or early non-zero exit while resolving on exit 0
// or a long-lived browser launch.

const dirs: string[] = [];

function scratchDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "inf-linux-open-"));
  dirs.push(dir);
  return dir;
}

function writeScript(dir: string, name: string, body: string): string {
  const path = join(dir, name);
  writeFileSync(path, `#!/bin/sh\n${body}\n`, "utf8");
  chmodSync(path, 0o755);
  return path;
}

describe("openExternalOnLinux", () => {
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it("rejects with the catalog message when the opener binary does not exist", async () => {
    const missing = join(scratchDir(), "no-such-xdg-open");
    await expect(
      openExternalOnLinux("https://auth.openai.com/oauth/authorize?probe=616", {
        command: missing,
        earlyExitMs: 500,
      }),
    ).rejects.toThrow(m.accountsConnectOpenFailed());
  });

  it("rejects with the catalog message when xdg-open exits non-zero within the early-exit window", async () => {
    const dir = scratchDir();
    const opener = writeScript(
      dir,
      "xdg-open",
      "echo \"xdg-open: no method available for opening '$1'\" >&2\nexit 3",
    );
    await expect(
      openExternalOnLinux("https://auth.openai.com/oauth/authorize?probe=616", {
        command: opener,
        earlyExitMs: 1_000,
      }),
    ).rejects.toThrow(m.accountsConnectOpenFailed());
  });

  it("resolves and passes the exact URL when xdg-open exits 0", async () => {
    const dir = scratchDir();
    const recorded = join(dir, "opened.txt");
    const opener = writeScript(dir, "xdg-open", `printf '%s' "$1" > "${recorded}"\nexit 0`);
    const url = "https://auth.openai.com/oauth/authorize?client_id=app&state=abc";

    await expect(
      openExternalOnLinux(url, {
        command: opener,
        earlyExitMs: 1_000,
      }),
    ).resolves.toBeUndefined();
    expect(readFileSync(recorded, "utf8")).toBe(url);
  });

  it("resolves once xdg-open stays alive past the early-exit window", async () => {
    const dir = scratchDir();
    const pidFile = join(dir, "pid.txt");
    const opener = writeScript(dir, "xdg-open", `echo $$ > "${pidFile}"\nsleep 30`);
    const started = Date.now();

    try {
      await expect(
        openExternalOnLinux("https://auth.openai.com/oauth/authorize?probe=stay", {
          command: opener,
          earlyExitMs: 150,
        }),
      ).resolves.toBeUndefined();
      expect(Date.now() - started).toBeLessThan(5_000);
    } finally {
      try {
        const pid = Number(readFileSync(pidFile, "utf8").trim());
        if (Number.isInteger(pid) && pid > 0) process.kill(pid, "SIGKILL");
      } catch {}
    }
  });
});
