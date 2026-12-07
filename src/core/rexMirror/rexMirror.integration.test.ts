import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { hostEnv } from "../hostEnv";
import type { TaskRecord } from "../storage/taskRecords";
import { findOnPath } from "../userBin";
import {
  appendRender,
  drawWholeSession,
  openMirrorFiles,
  statusReport,
  type TaskMirror,
} from "./mirror";
import { createRexCli, paneCommandFor, type RexCli, rexMirrorLabel } from "./rexCli";

/**
 * The mirror against the rex this computer has (AILV-14's approved build, as
 * corrected by AILV-87): a scratch server of its own under the test's folder, a
 * real session file, and the pane program the app ships. The mirror's whole
 * mechanism is a Rex session running the pane program over two files, so this
 * is the cheapest layer that sees a real server read it.
 *
 * It skips on a computer without rex, which no other test needs.
 */
const rex = findOnPath("rex", hostEnv());
const dir = scratchDir("rex-mirror-");
const socket = join(dir, "srv.sock");
const wrapper = join(dir, "bin", "rex");
const userData = join(dir, "userData");
const files = openMirrorFiles({ userData }, "task-1");
const resources = {
  packaged: false,
  resourcesDir: join(process.cwd(), "resources"),
  appDir: process.cwd(),
};
let server: ChildProcess | undefined;
let cli: RexCli;

const task = {
  id: "task-1",
  key: "INA2-1",
  title: "a task the mirror draws",
  sessionFile: join(dir, "session.jsonl"),
} as unknown as TaskRecord;

/** The wrapper the app's own `rex` lookup would find: this test's server, no other. */
function writeWrapper(): void {
  mkdirSync(join(dir, "bin"), { recursive: true });
  writeFileSync(wrapper, `#!/bin/sh\nexec "${rex}" -S "unix://${socket}" "$@"\n`, { mode: 0o755 });
}

async function waitForSocket(): Promise<void> {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (existsSync(socket)) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`the scratch rex server never listened at ${socket}`);
}

function ask(method: string, session: string, args: Record<string, unknown> = {}): unknown {
  const out = execFileSync(wrapper, ["api", "call", "-s", session, method, JSON.stringify(args)], {
    encoding: "utf8",
    timeout: 20_000,
  });
  return JSON.parse(out);
}

function blockOf(session: string): string {
  const view = ask("session.view", session) as {
    windows: { layers: { blocks: { block_id: string }[] }[] }[];
  };
  const block = view.windows[0]?.layers[0]?.blocks[0]?.block_id;
  if (!block) throw new Error("the scratch session has no block");
  return block;
}

beforeAll(async () => {
  if (!rex) return;
  writeWrapper();
  server = spawn(
    rex,
    [
      "server",
      "run",
      "--listen",
      `unix://${socket}`,
      "--state-dir",
      join(dir, "state"),
      "--restore=false",
    ],
    { stdio: "ignore" },
  );
  await waitForSocket();
  cli = createRexCli({ resources, findRex: () => wrapper });
});

afterAll(() => {
  server?.kill("SIGTERM");
});

// A real rex server on a throwaway socket, a shell wrapper for it and the
// pane's shell program over two files: slowest case 7.8 s, so a 40 s budget
// (docs/test-cohorts.md).
vi.setConfig({ testTimeout: 40_000 });

describe.skipIf(!rex)("the mirror's pane on this computer's rex", () => {
  it("reads the version and the status method the mirror builds against", async () => {
    const build = await cli.describe();
    expect(build?.version).toMatch(/^1\.\d/);
    expect(build?.revision ?? 0).toBeGreaterThan(0);
    const described = execFileSync(
      wrapper,
      ["api", "describe", "com.superlogical.terminal.program_status"],
      { encoding: "utf8", timeout: 20_000 },
    );
    // The report the mirror's own status reports are read with.
    expect(described).toContain("state");
  }, 60_000);

  it("draws a session file's own command and its whole output", () => {
    const output = Array.from({ length: 400 }, (_, index) => `line ${index}`);
    const record = [
      {
        type: "message",
        message: {
          role: "assistant",
          content: [
            {
              type: "toolCall",
              id: "call-1",
              name: "bash",
              arguments: { command: "GITHUB_TOKEN=ghp_notarealtoken01 pnpm -s test" },
            },
          ],
        },
      },
      {
        type: "message",
        message: {
          role: "toolResult",
          toolCallId: "call-1",
          toolName: "bash",
          isError: false,
          content: [{ type: "text", text: output.join("\n") }],
        },
      },
    ];
    writeFileSync(
      task.sessionFile as string,
      `${record.map((entry) => JSON.stringify(entry)).join("\n")}\n`,
    );
    const drawn = drawWholeSession(task, task.sessionFile as string, files);
    const pane = readFileSync(files.render, "utf8");
    expect(drawn.drawn).toBeGreaterThan(0);
    expect(pane).toContain("pnpm -s test");
    expect(pane).toContain("line 399");
    expect(pane).not.toContain("ghp_notarealtoken01");
  });

  it("reports the task's state and carries a typed line back to the app", async () => {
    const pane = paneCommandFor(resources, files);
    const created = await cli.newSession({
      label: rexMirrorLabel(task.id, task.key),
      command: pane.command,
      cwd: process.cwd(),
      env: pane.env,
    });
    expect(created.ok).toBe(true);
    const session = /session:[0-9a-f-]+/.exec(created.ok ? created.stdout : "")?.[0] ?? "";
    expect(session).not.toBe("");
    await new Promise((resolve) => setTimeout(resolve, 3_000));

    const blocked: TaskMirror["blocked"] = { kind: "question", message: "Merge it?" };
    appendRender(files, statusReport("blocked", { blocked }));
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    const status = ask("com.superlogical.terminal.program_status", session, {
      block_id: blockOf(session),
    }) as { records: { state: string; msg?: string }[] };
    expect(status.records[0]?.state).toBe("blocked");
    expect(status.records[0]?.msg).toBe("Merge it?");

    const screen = execFileSync(wrapper, ["capture", "--session", session], {
      encoding: "utf8",
      timeout: 20_000,
    });
    expect(screen).toContain("line 399");

    const sent = await cli.submit(session, "stop and explain");
    expect(sent.ok).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    expect(readFileSync(files.typed, "utf8")).toContain("stop and explain");

    expect((await cli.kill(session)).ok).toBe(true);
    const listed = await cli.sessions();
    expect(listed?.some((row) => row.id === session) ?? false).toBe(false);
  }, 90_000);

  it("reads no server as off rather than throwing, so the work path continues", async () => {
    const unreachable = createRexCli({
      resources,
      findRex: () => join(dir, "bin", "no-server"),
    });
    // `--autostart=false` keeps this a client with nowhere to go, the way a
    // computer whose server is not running answers, instead of starting one.
    writeFileSync(
      join(dir, "bin", "no-server"),
      `#!/bin/sh\nexec "${rex}" -S "unix://${join(dir, "missing.sock")}" --autostart=false "$@"\n`,
      { mode: 0o755 },
    );
    const sessions = await unreachable.sessions();
    const sent = await unreachable.submit("session:none", "hello");
    expect(sessions).toBeNull();
    expect(sent.ok).toBe(false);
  }, 60_000);
});
