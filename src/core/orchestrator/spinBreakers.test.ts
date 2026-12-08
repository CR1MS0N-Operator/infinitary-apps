/**
 * Active zero-progress spin circuit breakers (SCR-533):
 * 1. No-mutation breaker: pauses at a safe point and wakes the first mate after
 *    35 consecutive tool calls or 10M cumulative tokens without an edit, write,
 *    git commit, note_progress advance, or report.
 * 2. Low-output / repeated-tool loop guard: soft-pauses and wakes the first mate
 *    after 10 consecutive responses under 300 output tokens or 10 consecutive
 *    shell calls repeating the same polling prefix (sleep, tail, ps).
 *
 * Includes unit tests, a seeded property test over random event sequences, and
 * full CrewSupervisor integration tests via tests/helpers/crewHarness.ts.
 */
import type { FmUsage } from "@shared/events";
import { describe, expect, it } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import type { FakeSessionOptions } from "../../../tests/helpers/fakeSession";
import type { PollingShellPrefix } from "../session/shellCommandHint";
import {
  SPIN_LOOP_STREAK_LIMIT,
  SPIN_LOW_OUTPUT_TOKEN_LIMIT,
  SPIN_NO_MUTATION_CALL_LIMIT,
  SpinTracker,
} from "./spinBreakers";

fakeCrewTimersEachTest();

function safelyStoppingCrewmate(options: FakeSessionOptions = {}) {
  const crewmate = fakeCrewmate(options);
  const stops: (() => void)[] = [];
  crewmate.stopSafely = () =>
    new Promise((resolve) => {
      stops.push(() => {
        resolve("stopped");
        crewmate.finishPrompt();
      });
    });
  return Object.assign(crewmate, { stops });
}

describe("SpinTracker unit behavior (SCR-533)", () => {
  it("triggers no-mutation-calls at exactly 35 non-mutating tool calls and resets on forward mutations", () => {
    const tracker = new SpinTracker();
    for (let i = 1; i < SPIN_NO_MUTATION_CALL_LIMIT; i += 1) {
      expect(tracker.onToolStart(`c-${i}`, "read")).toBeUndefined();
    }
    // Pseudo-tools (compaction, retry) never count toward the streak.
    expect(tracker.onToolStart("compact", "compact_context")).toBeUndefined();
    expect(tracker.onToolStart("retry", "retry")).toBeUndefined();

    // Forward mutation at call 35 resets everything instead of tripping.
    expect(tracker.onToolStart("e-1", "edit")).toBeUndefined();
    expect(tracker.snapshot().noMutationCalls).toBe(0);

    // Now run 35 consecutive non-mutating calls -> trips on 35th.
    for (let i = 1; i < SPIN_NO_MUTATION_CALL_LIMIT; i += 1) {
      expect(tracker.onToolStart(`r-${i}`, "bash")).toBeUndefined();
    }
    const trigger = tracker.onToolStart("r-35", "bash");
    expect(trigger).toEqual({
      reason: "no-mutation-calls",
      calls: 35,
      tokens: 0,
    });
  });

  it("resets on write, git commit, note_progress, and report", () => {
    const tracker = new SpinTracker();
    const bump = () => {
      tracker.onToolStart("a", "read");
      tracker.onUsage({ input: 500_000, output: 100 });
      tracker.onResponse(100);
      expect(tracker.snapshot().noMutationCalls).toBe(1);
      expect(tracker.snapshot().noMutationTokens).toBe(500_100);
      expect(tracker.snapshot().lowOutputStreak).toBe(1);
    };

    bump();
    tracker.onToolStart("w", "write");
    expect(tracker.snapshot()).toEqual({
      noMutationCalls: 0,
      noMutationTokens: 0,
      lowOutputStreak: 0,
      shellPrefixStreak: 0,
    });

    bump();
    tracker.noteCommandHint("gc", { gitCommit: true });
    tracker.onToolStart("gc", "bash");
    expect(tracker.snapshot().noMutationCalls).toBe(0);

    bump();
    tracker.onToolStart("np", "note_progress");
    expect(tracker.snapshot().noMutationCalls).toBe(0);

    bump();
    tracker.onToolStart("rep", "mcp_infinitary_report");
    expect(tracker.snapshot().noMutationCalls).toBe(0);
  });

  it("triggers no-mutation-tokens at 10M cumulative tokens without double-counting reasoning", () => {
    const tracker = new SpinTracker();
    // 4 calls of 2.5M total tokens each (reasoning is already inside output and excluded).
    for (let i = 0; i < 3; i += 1) {
      expect(
        tracker.onUsage({
          input: 100_000,
          output: 1_000,
          cacheRead: 2_399_000,
          reasoning: 5_000_000,
        }),
      ).toBeUndefined();
    }
    expect(tracker.snapshot().noMutationTokens).toBe(7_500_000);
    const trigger = tracker.onUsage({
      input: 100_000,
      output: 1_000,
      cacheRead: 2_399_000,
    });
    expect(trigger).toEqual({
      reason: "no-mutation-tokens",
      calls: 0,
      tokens: 10_000_000,
    });
  });

  it("triggers low-output-loop after 10 consecutive responses under 300 output tokens", () => {
    const tracker = new SpinTracker();
    for (let i = 1; i < SPIN_LOOP_STREAK_LIMIT; i += 1) {
      expect(tracker.onResponse(299)).toBeUndefined();
    }
    // Exactly 300 output tokens breaks the low-output streak.
    expect(tracker.onResponse(SPIN_LOW_OUTPUT_TOKEN_LIMIT)).toBeUndefined();
    expect(tracker.snapshot().lowOutputStreak).toBe(0);

    for (let i = 1; i < SPIN_LOOP_STREAK_LIMIT; i += 1) {
      expect(tracker.onResponse(120)).toBeUndefined();
    }
    const trigger = tracker.onResponse(80);
    expect(trigger?.reason).toBe("low-output-loop");
    expect(trigger?.streak).toBe(10);
  });

  it("counts a turn's whole usage as tokens only, never as one response", () => {
    const tracker = new SpinTracker();
    // Ten short turns' totals are no run of short replies: each turn's usage
    // arrives once, whatever the backend summed into it.
    for (let i = 0; i < 10; i += 1) {
      expect(tracker.onUsage({ input: 50_000, output: 90 })).toBeUndefined();
    }
    expect(tracker.snapshot().lowOutputStreak).toBe(0);
    expect(tracker.snapshot().noMutationTokens).toBe(500_900);
  });

  it("triggers repeated-shell-prefix after 10 consecutive identical polling prefixes and resets on change", () => {
    const tracker = new SpinTracker();
    for (let i = 1; i <= 9; i += 1) {
      tracker.noteCommandHint(`s-${i}`, { shellPrefix: "sleep" });
      expect(tracker.onToolStart(`s-${i}`, "bash")).toBeUndefined();
    }
    // Switching prefix to tail restarts the prefix streak at 1.
    tracker.noteCommandHint("t-1", { shellPrefix: "tail" });
    expect(tracker.onToolStart("t-1", "bash")).toBeUndefined();
    expect(tracker.snapshot().shellPrefix).toBe("tail");
    expect(tracker.snapshot().shellPrefixStreak).toBe(1);

    for (let i = 2; i < SPIN_LOOP_STREAK_LIMIT; i += 1) {
      tracker.noteCommandHint(`t-${i}`, { shellPrefix: "tail" });
      expect(tracker.onToolStart(`t-${i}`, "bash")).toBeUndefined();
    }
    tracker.noteCommandHint("t-10", { shellPrefix: "tail" });
    const trigger = tracker.onToolStart("t-10", "bash");
    expect(trigger?.reason).toBe("repeated-shell-prefix");
    expect(trigger?.prefix).toBe("tail");
    expect(trigger?.streak).toBe(10);
  });
});

/**
 * Formal verification property test (seeded PRNG, deterministic):
 * Rule: Across every sequence of tool calls, shell hints, usage readings,
 * progress pseudo-tools, and forward artifacts, any forward artifact resets
 * all spin counters to zero, and a breaker trips if and only if a streak
 * reaches its exact threshold (35 no-mutation calls, 10,000,000 tokens,
 * 10 consecutive <300-output responses, or 10 consecutive same sleep/tail/ps
 * shell prefixes).
 */
describe("SpinTracker formal verification property test", () => {
  function mulberry32(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  it("matches the independent specification across 2,000 seeded random event sequences", () => {
    const SEED = 0x533_5331;
    const CASES = 2_000;
    const rand = mulberry32(SEED);
    const prefixes: readonly PollingShellPrefix[] = ["sleep", "tail", "ps"];
    const forwardTools = ["edit", "write", "note_progress", "report", "Edit", "Write"] as const;
    const readTools = ["read", "grep", "ls", "bash"] as const;

    for (let c = 0; c < CASES; c += 1) {
      const tracker = new SpinTracker();
      // Independent reference model derived directly from the plain-English rule.
      let refCalls = 0;
      let refTokens = 0;
      let refLowOut = 0;
      let refPrefix: PollingShellPrefix | undefined;
      let refPrefixStreak = 0;

      const steps = 1 + Math.floor(rand() * 80);
      for (let s = 0; s < steps; s += 1) {
        const roll = rand();
        const callId = `c-${c}-${s}`;
        if (roll < 0.08) {
          // Progress pseudo-tool: must be a complete no-op.
          const tool = rand() < 0.5 ? "compact_context" : "retry";
          expect(tracker.onToolStart(callId, tool)).toBeUndefined();
        } else if (roll < 0.22) {
          // Forward artifact: tool or git commit resets all counters.
          if (rand() < 0.25) {
            tracker.noteCommandHint(callId, { gitCommit: true });
            expect(tracker.onToolStart(callId, "bash")).toBeUndefined();
          } else {
            const tool = forwardTools[Math.floor(rand() * forwardTools.length)] ?? "edit";
            expect(tracker.onToolStart(callId, tool)).toBeUndefined();
          }
          refCalls = 0;
          refTokens = 0;
          refLowOut = 0;
          refPrefix = undefined;
          refPrefixStreak = 0;
        } else if (roll < 0.62) {
          // Non-mutating tool call (optionally with polling shell prefix).
          const isPolling = rand() < 0.45;
          const prefix = isPolling ? prefixes[Math.floor(rand() * prefixes.length)] : undefined;
          if (prefix) tracker.noteCommandHint(callId, { shellPrefix: prefix });
          const tool = prefix
            ? "bash"
            : (readTools[Math.floor(rand() * readTools.length)] ?? "read");
          const actual = tracker.onToolStart(callId, tool);

          refCalls += 1;
          if (prefix) {
            if (refPrefix === prefix) refPrefixStreak += 1;
            else {
              refPrefix = prefix;
              refPrefixStreak = 1;
            }
          } else {
            refPrefix = undefined;
            refPrefixStreak = 0;
          }
          const expectedReason =
            refPrefixStreak >= 10
              ? "repeated-shell-prefix"
              : refCalls >= 35
                ? "no-mutation-calls"
                : undefined;
          expect(actual?.reason).toBe(expectedReason);
          if (actual) {
            tracker.reset();
            refCalls = 0;
            refTokens = 0;
            refLowOut = 0;
            refPrefix = undefined;
            refPrefixStreak = 0;
          }
        } else {
          // Usage reading.
          const input = Math.floor(rand() * 250_000);
          const cacheRead = Math.floor(rand() * 2_000_000);
          const output = rand() < 0.65 ? Math.floor(rand() * 300) : 300 + Math.floor(rand() * 800);
          const usage: FmUsage = { input, output, cacheRead, reasoning: Math.floor(rand() * 5000) };
          const tokenTrigger = tracker.onUsage(usage);

          refTokens += input + output + cacheRead;
          expect(tokenTrigger?.reason).toBe(
            refTokens >= 10_000_000 ? "no-mutation-tokens" : undefined,
          );
          if (tokenTrigger) {
            tracker.reset();
            refCalls = 0;
            refTokens = 0;
            refLowOut = 0;
            refPrefix = undefined;
            refPrefixStreak = 0;
          }

          // One response follows the reading, counted on its own output.
          const responseTrigger = tracker.onResponse(output);
          refLowOut = output < 300 ? refLowOut + 1 : 0;
          expect(responseTrigger?.reason).toBe(refLowOut >= 10 ? "low-output-loop" : undefined);
          if (responseTrigger) {
            tracker.reset();
            refCalls = 0;
            refTokens = 0;
            refLowOut = 0;
            refPrefix = undefined;
            refPrefixStreak = 0;
          }
        }

        expect(tracker.snapshot()).toEqual({
          noMutationCalls: refCalls,
          noMutationTokens: refTokens,
          lowOutputStreak: refLowOut,
          ...(refPrefix ? { shellPrefix: refPrefix } : {}),
          shellPrefixStreak: refPrefixStreak,
        });
      }
    }
  });
});

describe("CrewSupervisor spin circuit breakers integration (SCR-533)", () => {
  it("soft-pauses at 35 no-mutation calls, notes timeline, and wakes the first mate", async () => {
    const crewmate = safelyStoppingCrewmate();
    const h = setup(crewmate);
    const { taskId } = await h.supervisor.intake.commission({
      title: "Inspect logs",
      intent: intentOf("inspect logs"),
    });
    await tick();

    for (let i = 1; i <= 34; i += 1) {
      crewmate.emit({ type: "tool_start", taskId, callId: `c-${i}`, toolName: "read" });
    }
    expect(crewmate.stops).toHaveLength(0);

    crewmate.emit({ type: "tool_start", taskId, callId: "c-35", toolName: "read" });
    await tick();

    expect(crewmate.stops).toHaveLength(1);
    const spinWake = h.ops.find((op) => op.includes("spin circuit breaker"));
    expect(spinWake).toContain("35 consecutive tool calls");
    expect(spinWake).toContain("soft-paused at a safe point");

    // The pause is also on the task's own timeline, not only in the wake.
    const note = h.tasks.timeline(taskId).find((event) => event.data?.spinBreaker !== undefined);
    expect(note?.text).toContain("35 tool calls");
    expect(note?.data?.spinBreaker).toMatchObject({ reason: "no-mutation-calls", calls: 35 });

    // Finish the safe stop and verify it does NOT emit an update pause or turn failure.
    crewmate.stops[0]?.();
    await tick();
    expect(h.ops.filter((op) => op.includes("failed"))).toHaveLength(0);
  });

  it("soft-pauses at 10M cumulative tokens without forward mutation and ignores observed usage", async () => {
    const crewmate = safelyStoppingCrewmate();
    const h = setup(crewmate);
    const { taskId } = await h.supervisor.intake.commission({
      title: "Analyze traces",
      intent: intentOf("analyze traces"),
    });
    await tick();

    // Observed-only usage must not count toward spin breaker.
    crewmate.emit({
      type: "turn_end",
      taskId,
      observed: { input: 12_000_000, output: 500 },
    });
    expect(crewmate.stops).toHaveLength(0);

    crewmate.emit({
      type: "turn_end",
      taskId,
      usage: { input: 100_000, output: 500, cacheRead: 9_900_000 },
    });
    await tick();

    expect(crewmate.stops).toHaveLength(1);
    const spinWake = h.ops.find((op) => op.includes("spin circuit breaker"));
    expect(spinWake).toContain("10.0M tokens");
  });

  it("soft-pauses after 10 consecutive responses under 300 output tokens", async () => {
    const crewmate = safelyStoppingCrewmate();
    const h = setup(crewmate);
    await h.supervisor.intake.commission({
      title: "Poll status",
      intent: intentOf("poll status"),
    });
    await tick();

    for (let i = 1; i <= 9; i += 1) {
      crewmate.emit({ type: "response_measured", output: 110 });
    }
    expect(crewmate.stops).toHaveLength(0);

    crewmate.emit({ type: "response_measured", output: 95 });
    await tick();

    expect(crewmate.stops).toHaveLength(1);
    const spinWake = h.ops.find((op) => op.includes("spin circuit breaker"));
    expect(spinWake).toContain("10 consecutive responses under 300 output tokens");
  });

  it("soft-pauses after 10 consecutive repeated polling shell prefixes and never broadcasts tool_command_hint", async () => {
    const crewmate = safelyStoppingCrewmate();
    const h = setup(crewmate);
    const { taskId } = await h.supervisor.intake.commission({
      title: "Wait for tests",
      intent: intentOf("wait for tests"),
    });
    await tick();

    for (let i = 1; i <= 9; i += 1) {
      crewmate.emit({
        type: "tool_command_hint",
        callId: `p-${i}`,
        toolName: "bash",
        shellPrefix: "sleep",
      });
      crewmate.emit({ type: "tool_start", taskId, callId: `p-${i}`, toolName: "bash" });
    }
    expect(crewmate.stops).toHaveLength(0);

    crewmate.emit({
      type: "tool_command_hint",
      callId: "p-10",
      toolName: "bash",
      shellPrefix: "sleep",
    });
    crewmate.emit({ type: "tool_start", taskId, callId: "p-10", toolName: "bash" });
    await tick();

    expect(crewmate.stops).toHaveLength(1);
    const spinWake = h.ops.find((op) => op.includes("spin circuit breaker"));
    expect(spinWake).toContain("10 consecutive sleep commands");
    // tool_command_hint is owner-only and must never cross into broadcast FmEvents.
    expect(h.events.some((event) => (event as { type: string }).type === "tool_command_hint")).toBe(
      false,
    );
  });
});
