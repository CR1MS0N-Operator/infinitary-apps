import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";

/**
 * The pi-durable prototype's crash-resume proof: SIGKILL a real child
 * process mid-tool-call against the harness shape the adapter builds, then
 * reopen the same SQLite storage in a fresh process. What the captain's
 * adoption words named: the per-tool replay decision is the harness's own,
 * replacing INF-3089's app-side repair — a replay-safe tool reruns from
 * its top and the run settles with exactly one tool call and one result;
 * a replay-unsafe one never re-executes and the model answers around the
 * typed interrupted error. The worker (`tests/helpers/durableCrashWorker.mjs`)
 * runs plain node with a scripted stand-in model: no network, no secrets.
 */

const worker = join(__dirname, "durableCrashWorker.mjs");

function startWorker(dir: string, mode: "start" | "resume", replay: "safe" | "unsafe") {
  const child = spawn(process.execPath, [worker, dir, mode], {
    env: { ...process.env, WORKER_REPLAY: replay },
    stdio: "ignore",
  });
  // The exit promise is armed at spawn: a fast worker can exit before the
  // test awaits it, and a listener attached then would never fire.
  const exited = new Promise<number | null>((resolve) => {
    child.on("exit", (code) => resolve(code));
  });
  return { child, exited };
}

function stepsOf(dir: string): string {
  try {
    return readFileSync(join(dir, "tool-steps.txt"), "utf8");
  } catch {
    return "";
  }
}

async function until(expectation: () => boolean, ms = 30_000, what = "the worker"): Promise<void> {
  const end = Date.now() + ms;
  while (!expectation()) {
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}.`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

describe.each(["safe", "unsafe"] as const)("crash mid-tool-call, replay %s", (replay) => {
  it("the harness's replay policy, not app-side repair, decides the interrupted call", async () => {
    const dir = scratchDir("infinitary-durable-crash-");
    // First process: submit, enter the slow tool, die mid-step.
    const first = startWorker(dir, "start", replay);
    await until(() => stepsOf(dir).includes("step 1"), 30_000, "the tool's first step");
    first.child.kill("SIGKILL");
    await first.exited;
    const beforeCrash = stepsOf(dir);
    expect(beforeCrash).toContain("begin");
    // Resume in a fresh process against the same storage.
    const second = startWorker(dir, "resume", replay);
    const finished = join(dir, "finished-resume.txt");
    await until(() => existsSync(finished), 60_000, "the resumed run to settle");
    await second.exited;
    const outcome = readFileSync(finished, "utf8").trim();
    const steps = stepsOf(dir);
    const transcript = readFileSync(join(dir, "transcript-resume.txt"), "utf8");
    if (replay === "safe") {
      // The interrupted tool reran from its top in the new process: two
      // begin lines, and the run settled done.
      const begins = steps.split("\n").filter((line) => line.startsWith("begin"));
      expect(begins.length).toBe(2);
      expect(outcome).toContain("done");
      expect(transcript).toContain("toolCall:record_steps");
      expect(transcript).toContain("recorded 4 steps");
      // Exactly one tool call and one result in the transcript.
      expect((transcript.match(/pi\.assistant toolCall:record_steps/g) ?? []).length).toBe(1);
    } else {
      // Nothing re-executes: still one begin line, and the model
      // received the typed interrupted error the harness wrote.
      const begins = steps.split("\n").filter((line) => line.startsWith("begin"));
      expect(begins.length).toBe(1);
      expect(outcome).toContain("done");
      expect(transcript).toMatch(/interrupted/);
    }
    // Exactly-once admission across the crash: the re-admitted request id
    // returned the original submission, no second user message.
    const users = (transcript.match(/pi\.user/g) ?? []).length;
    expect(users).toBe(1);
  }, 120_000);
});
