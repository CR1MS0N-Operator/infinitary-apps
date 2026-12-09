import type { ExtensionToolContext } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
import {
  backgroundJobCapRefusal,
  createEventBashTool,
  type EventBashInput,
  isLeadingSleepCommand,
  MAX_BACKGROUND_JOBS_PER_TURN,
  SLEEP_COMMAND_REFUSAL,
} from "./bashTool";

const CTX = {} as ExtensionToolContext;

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: () => number, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)] as T;
}

describe("the crewmate's event-driven bash", () => {
  it("takes the line the record shows for a command, and runs the command alone", async () => {
    const ran: EventBashInput[] = [];
    const tool = createEventBashTool(async (input) => {
      ran.push(input);
      return { kind: "done", exitCode: 0, output: "ok" };
    });
    const parameters = tool.parameters as {
      properties: Record<string, { type?: string }>;
      required?: string[];
    };
    expect(parameters.properties.description?.type).toBe("string");
    expect(parameters.required ?? []).not.toContain("description");

    const result = await tool.execute(
      "c1",
      { command: "pnpm test", description: "Run the unit tests" },
      undefined,
      undefined,
      CTX,
    );
    expect(ran).toEqual([{ command: "pnpm test" }]);
    expect(result.content).toEqual([{ type: "text", text: "exit 0\nok" }]);
  });

  it("rejects leading or bare sleep commands without calling the runner", async () => {
    const ran: EventBashInput[] = [];
    const tool = createEventBashTool(async (input) => {
      ran.push(input);
      return { kind: "done", exitCode: 0, output: "ok" };
    });

    const sleepCommands = [
      "sleep 240",
      "sleep 240; echo t",
      "sleep 220 && grep -n PASS rounds.log",
      "  \n# wait for tests\n  sleep 10 || true",
      "/bin/sleep 30",
      "/usr/bin/sleep 5",
      'FOO=1 BAR="a b" sleep 15',
      "env -i FOO=1 sleep 10",
      "env -u PATH sleep 10",
      'env -S "sleep 10"',
      "command sleep 10",
      "command -- sleep 10",
      "exec sleep 60",
      "exec -a sleeper sleep 60",
      "nohup sleep 60 &",
      "time -p sleep 5",
      "time nohup env FOO=1 command sleep 5",
      "(sleep 10; echo done)",
      "{ sleep 10; echo done; }",
      "'sleep' 10",
      '"sleep" 10',
      "\\sleep 10",
      "! sleep 5",
    ];

    for (const command of sleepCommands) {
      await expect(tool.execute("c", { command }, undefined, undefined, CTX)).rejects.toThrow(
        SLEEP_COMMAND_REFUSAL,
      );
    }
    expect(ran).toEqual([]);
  });

  it("allows non-leading or non-sleep commands through to the runner", async () => {
    const ran: EventBashInput[] = [];
    const tool = createEventBashTool(async (input) => {
      ran.push(input);
      return { kind: "done", exitCode: 0, output: "ok" };
    });

    const allowedCommands = [
      'echo "sleep 10"',
      "rg sleep src/core/pi/bashTool.ts",
      "git status",
      "pnpm test && sleep 1",
      "command -v sleep",
      "command -V sleep",
      "sleepy 10",
      "./sleep-helper.sh 5",
      "# sleep 10",
      "   ",
    ];

    for (const command of allowedCommands) {
      const result = await tool.execute("c", { command }, undefined, undefined, CTX);
      expect(result.content).toEqual([{ type: "text", text: "exit 0\nok" }]);
    }
    expect(ran.map((item) => item.command)).toEqual(allowedCommands);
  });

  it("caps repeated background-job spawns within one turn and resets on the next turn", async () => {
    let turn = 1;
    let jobSeq = 0;
    const ran: EventBashInput[] = [];
    const tool = createEventBashTool(
      async (input) => {
        ran.push(input);
        if (input.command.startsWith("quick")) {
          return { kind: "done", exitCode: 0, output: "fast" };
        }
        jobSeq += 1;
        return { kind: "job", jobId: `job-${jobSeq}`, tail: "" };
      },
      { turn: () => turn },
    );

    // Quick synchronous commands never consume the background-job cap.
    for (let k = 0; k < MAX_BACKGROUND_JOBS_PER_TURN + 3; k += 1) {
      const res = await tool.execute("c", { command: `quick-${k}` }, undefined, undefined, CTX);
      expect(res.content).toEqual([{ type: "text", text: "exit 0\nfast" }]);
    }

    // Spawn up to the cap with a mix of explicit background and auto-backgrounded jobs.
    for (let k = 0; k < MAX_BACKGROUND_JOBS_PER_TURN; k += 1) {
      const background = k % 2 === 0;
      const res = await tool.execute(
        "c",
        { command: `long-${k}`, ...(background ? { background: true } : {}) },
        undefined,
        undefined,
        CTX,
      );
      expect(JSON.stringify(res.content)).toContain(`job-${k + 1}`);
    }

    const callsAtCap = ran.length;
    await expect(
      tool.execute("c", { command: "long-over-cap" }, undefined, undefined, CTX),
    ).rejects.toThrow(backgroundJobCapRefusal(MAX_BACKGROUND_JOBS_PER_TURN));
    await expect(
      tool.execute(
        "c",
        { command: "long-over-cap-bg", background: true },
        undefined,
        undefined,
        CTX,
      ),
    ).rejects.toThrow(backgroundJobCapRefusal(MAX_BACKGROUND_JOBS_PER_TURN));
    expect(ran.length).toBe(callsAtCap);

    // Advancing to a new turn resets the counter.
    turn += 1;
    const nextRes = await tool.execute(
      "c",
      { command: "long-next-turn", background: true },
      undefined,
      undefined,
      CTX,
    );
    expect(JSON.stringify(nextRes.content)).toContain(`job-${MAX_BACKGROUND_JOBS_PER_TURN + 1}`);
  });

  it("prevents a parallel batch of explicit background calls from exceeding the per-turn cap", async () => {
    let spawned = 0;
    const tool = createEventBashTool(
      async () => {
        spawned += 1;
        await Promise.resolve();
        return { kind: "job", jobId: `bg-${spawned}`, tail: "" };
      },
      { maxBackgroundJobsPerTurn: 3 },
    );

    const settled = await Promise.allSettled(
      Array.from({ length: 6 }, (_, idx) =>
        tool.execute(
          `p-${idx}`,
          { command: `work-${idx}`, background: true },
          undefined,
          undefined,
          CTX,
        ),
      ),
    );
    const fulfilled = settled.filter((r) => r.status === "fulfilled");
    const rejected = settled.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(3);
    expect(rejected).toHaveLength(3);
    expect(spawned).toBe(3);
  });

  it("prevents a parallel batch of ordinary calls that auto-background from exceeding the per-turn cap", async () => {
    let spawned = 0;
    const tool = createEventBashTool(
      async () => {
        spawned += 1;
        await Promise.resolve();
        return { kind: "job", jobId: `auto-${spawned}`, tail: "" };
      },
      { maxBackgroundJobsPerTurn: 3 },
    );

    const settled = await Promise.allSettled(
      Array.from({ length: 6 }, (_, idx) =>
        tool.execute(`p-${idx}`, { command: `slow-build-${idx}` }, undefined, undefined, CTX),
      ),
    );
    const fulfilled = settled.filter((r) => r.status === "fulfilled");
    const rejected = settled.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(3);
    expect(rejected).toHaveLength(3);
    expect(spawned).toBe(3);
    for (const r of rejected) {
      expect((r as PromiseRejectedResult).reason.message).toBe(backgroundJobCapRefusal(3));
    }
  });

  it("property: leading sleep commands are always rejected and non-leading commands pass (seed 20261206)", async () => {
    const rng = mulberry32(20261206);
    const prefixes = ["", "  ", "\t\n", "# waiting\n", "( ", "{ ", "! ", "(# note\n  "];
    const envVars = ["", "FOO=1 ", 'BAR="x y" ', "A=1 B='2 3' "];
    const wrappers = [
      "",
      "env ",
      "env -i ",
      "env -u PATH FOO=1 ",
      "command ",
      "command -- ",
      "exec ",
      "exec -a tag ",
      "nohup ",
      "time -p ",
      "time env FOO=1 command ",
    ];
    const sleepForms = ["sleep", "/bin/sleep", "/usr/bin/sleep", "'sleep'", '"sleep"', "\\sleep"];
    const nonSleepForms = [
      "echo",
      "rg",
      "git",
      "pnpm",
      "sleepy",
      "./sleep",
      "command -v sleep",
      "node",
    ];
    const tails = [
      " 10",
      " 240; echo done",
      " 5 && ls",
      " 1 || true",
      "",
      " 30 &",
      " 15\ntail -n 20 out.log",
    ];

    for (let n = 0; n < 500; n += 1) {
      const prefix = pick(rng, prefixes);
      const env = pick(rng, envVars);
      const wrapper = pick(rng, wrappers);
      const tail = pick(rng, tails);
      const isSleep = rng() < 0.5;
      const body = isSleep
        ? `${pick(rng, sleepForms)}${tail}`
        : `${pick(rng, nonSleepForms)} "sleep 10" && sleep 1`;
      const command = `${prefix}${env}${wrapper}${body}`;
      expect(isLeadingSleepCommand(command)).toBe(isSleep);
    }
  });

  it("property: per-turn background-job cap holds across arbitrary command and turn sequences (seed 20261207)", async () => {
    const rng = mulberry32(20261207);
    for (let trial = 0; trial < 200; trial += 1) {
      const cap = 1 + Math.floor(rng() * 6);
      let turn = 0;
      let expectedInTurn = 0;
      let runnerCalls = 0;
      const tool = createEventBashTool(
        async (input) => {
          runnerCalls += 1;
          if (input.command === "sync") return { kind: "done", exitCode: 0, output: "ok" };
          return { kind: "job", jobId: `j-${runnerCalls}`, tail: "" };
        },
        { turn: () => turn, maxBackgroundJobsPerTurn: cap },
      );

      for (let step = 0; step < 25; step += 1) {
        const action = pick(rng, ["sync", "auto-job", "bg-job", "sleep", "new-turn"] as const);
        if (action === "new-turn") {
          turn += 1;
          expectedInTurn = 0;
          continue;
        }
        const beforeCalls = runnerCalls;
        if (action === "sleep") {
          await expect(
            tool.execute("c", { command: "sleep 10; echo x" }, undefined, undefined, CTX),
          ).rejects.toThrow(SLEEP_COMMAND_REFUSAL);
          expect(runnerCalls).toBe(beforeCalls);
          continue;
        }
        if (expectedInTurn >= cap) {
          await expect(
            tool.execute(
              "c",
              {
                command: action === "sync" ? "sync" : "slow",
                ...(action === "bg-job" ? { background: true } : {}),
              },
              undefined,
              undefined,
              CTX,
            ),
          ).rejects.toThrow(backgroundJobCapRefusal(cap));
          expect(runnerCalls).toBe(beforeCalls);
          continue;
        }
        const res = await tool.execute(
          "c",
          {
            command: action === "sync" ? "sync" : "slow",
            ...(action === "bg-job" ? { background: true } : {}),
          },
          undefined,
          undefined,
          CTX,
        );
        expect(runnerCalls).toBe(beforeCalls + 1);
        if (action === "sync") {
          expect(res.content).toEqual([{ type: "text", text: "exit 0\nok" }]);
        } else {
          expectedInTurn += 1;
          expect(expectedInTurn).toBeLessThanOrEqual(cap);
          expect(JSON.stringify(res.content)).toContain("Still running as background job");
        }
      }
    }
  });
});
