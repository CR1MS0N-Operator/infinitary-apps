import { type FmUsage, isProgressTool } from "@shared/events";
import { formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import {
  normalizeToolName,
  type PollingShellPrefix,
  type ShellCommandHint,
} from "../session/shellCommandHint";
import type { TaskRuntime } from "./crewRuntime";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";

/**
 * Active zero-progress spin circuit breakers (SCR-533).
 *
 * Infinitary's idle ladder detects quiet stalls, not active token-burning spin
 * where a crewmate executes dozens of read/shell/poll tool calls without
 * producing any forward artifact. Two complementary guards run in the host
 * supervisor:
 *
 * 1. No-mutation breaker: pauses at a safe point and wakes the first mate after
 *    35 consecutive tool calls or 10M cumulative tokens without an edit, write,
 *    git commit, note_progress advance, or report.
 * 2. Low-output / repeated-tool loop guard: soft-pauses and wakes the first mate
 *    after 10 consecutive model responses producing < 300 output tokens, or 10
 *    consecutive shell calls repeating the same polling prefix (sleep, tail, ps).
 */

export const SPIN_NO_MUTATION_CALL_LIMIT = 35;
export const SPIN_NO_MUTATION_TOKEN_LIMIT = 10_000_000;
export const SPIN_LOOP_STREAK_LIMIT = 10;
export const SPIN_LOW_OUTPUT_TOKEN_LIMIT = 300;

export type SpinBreakerReason =
  | "no-mutation-calls"
  | "no-mutation-tokens"
  | "low-output-loop"
  | "repeated-shell-prefix";

export type SpinTrigger = {
  reason: SpinBreakerReason;
  calls: number;
  tokens: number;
  streak?: number;
  prefix?: PollingShellPrefix;
};

export type SpinState = {
  noMutationCalls: number;
  noMutationTokens: number;
  lowOutputStreak: number;
  shellPrefix?: PollingShellPrefix;
  shellPrefixStreak: number;
};

const FORWARD_MUTATION_TOOLS: ReadonlySet<string> = new Set([
  "edit",
  "multiedit",
  "edit_file",
  "replace_file_content",
  "multi_replace_file_content",
  "write",
  "notebookedit",
  "write_file",
  "write_to_file",
  "note_progress",
  "report",
  // Antigravity MCP-prefixed infinitary tools (e.g. mcp_infinitary_note_progress)
  "mcp_infinitary_note_progress",
  "mcp_infinitary_report",
]);

export function isForwardMutationTool(toolName: string): boolean {
  return FORWARD_MUTATION_TOOLS.has(normalizeToolName(toolName));
}

/**
 * Total tokens billed by a usage reading: input + output + cacheRead + cacheWrite.
 * Reasoning tokens are already included in output (`src/shared/events.ts`) and are
 * never added to totals.
 */
export function usageTotalTokens(usage: FmUsage): number {
  const safe = (n: number | undefined): number =>
    typeof n === "number" && Number.isFinite(n) && n > 0 ? n : 0;
  return safe(usage.input) + safe(usage.output) + safe(usage.cacheRead) + safe(usage.cacheWrite);
}

/**
 * Pure per-task spin state machine, separated from supervisor I/O so every
 * transition and invariant can be tested deterministically and via property tests.
 */
export class SpinTracker {
  private noMutationCalls = 0;
  private noMutationTokens = 0;
  private lowOutputStreak = 0;
  private shellPrefix: PollingShellPrefix | undefined;
  private shellPrefixStreak = 0;
  private readonly hints = new Map<string, ShellCommandHint>();

  snapshot(): SpinState {
    return {
      noMutationCalls: this.noMutationCalls,
      noMutationTokens: this.noMutationTokens,
      lowOutputStreak: this.lowOutputStreak,
      ...(this.shellPrefix ? { shellPrefix: this.shellPrefix } : {}),
      shellPrefixStreak: this.shellPrefixStreak,
    };
  }

  noteCommandHint(callId: string, hint: ShellCommandHint): void {
    this.hints.set(callId, hint);
    // Bound pending hints if a backend emits a hint whose tool_start never arrives.
    if (this.hints.size > 64) {
      const oldest = this.hints.keys().next().value;
      if (oldest !== undefined) this.hints.delete(oldest);
    }
  }

  reset(): void {
    this.noMutationCalls = 0;
    this.noMutationTokens = 0;
    this.lowOutputStreak = 0;
    this.shellPrefix = undefined;
    this.shellPrefixStreak = 0;
    this.hints.clear();
  }

  onToolStart(callId: string, toolName: string): SpinTrigger | undefined {
    if (isProgressTool(toolName)) return undefined;
    const hint = this.hints.get(callId);
    if (hint) this.hints.delete(callId);

    if (isForwardMutationTool(toolName) || hint?.gitCommit === true) {
      this.reset();
      return undefined;
    }

    this.noMutationCalls += 1;

    if (hint?.shellPrefix) {
      if (this.shellPrefix === hint.shellPrefix) {
        this.shellPrefixStreak += 1;
      } else {
        this.shellPrefix = hint.shellPrefix;
        this.shellPrefixStreak = 1;
      }
    } else {
      this.shellPrefix = undefined;
      this.shellPrefixStreak = 0;
    }

    if (this.shellPrefix && this.shellPrefixStreak >= SPIN_LOOP_STREAK_LIMIT) {
      return {
        reason: "repeated-shell-prefix",
        calls: this.noMutationCalls,
        tokens: this.noMutationTokens,
        streak: this.shellPrefixStreak,
        prefix: this.shellPrefix,
      };
    }

    if (this.noMutationCalls >= SPIN_NO_MUTATION_CALL_LIMIT) {
      return {
        reason: "no-mutation-calls",
        calls: this.noMutationCalls,
        tokens: this.noMutationTokens,
      };
    }

    return undefined;
  }

  /**
   * One response's output, as its backend measured it: the low-output guard
   * counts replies, so ten short ones are ten replies on every backend,
   * whatever a turn's own usage adds up to.
   */
  onResponse(output: number): SpinTrigger | undefined {
    if (!Number.isFinite(output) || output < 0) return undefined;
    if (output < SPIN_LOW_OUTPUT_TOKEN_LIMIT) {
      this.lowOutputStreak += 1;
    } else {
      this.lowOutputStreak = 0;
    }
    if (this.lowOutputStreak < SPIN_LOOP_STREAK_LIMIT) return undefined;
    return {
      reason: "low-output-loop",
      calls: this.noMutationCalls,
      tokens: this.noMutationTokens,
      streak: this.lowOutputStreak,
    };
  }

  onUsage(usage: FmUsage): SpinTrigger | undefined {
    const total = usageTotalTokens(usage);
    this.noMutationTokens += total;

    if (this.noMutationTokens >= SPIN_NO_MUTATION_TOKEN_LIMIT) {
      return {
        reason: "no-mutation-tokens",
        calls: this.noMutationCalls,
        tokens: this.noMutationTokens,
      };
    }

    return undefined;
  }
}

export type SpinBreakersHost = {
  now(): number;
  bypassesSupervision(taskId: string): boolean;
  wakeFirstmate(task: TaskRuntime, trigger: SpinTrigger, at: number): void;
};

/** Format a token count concisely for timeline notes (e.g. `10.2M`, `850k`, `420`). */
export function formatSpinTokens(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}k`;
  return String(Math.round(tokens));
}

export function spinTimelineNote(trigger: SpinTrigger): string {
  const tokens = formatNumber(trigger.tokens);
  switch (trigger.reason) {
    case "no-mutation-calls":
      return m.crewSpinNoteNoMutationCalls({ calls: trigger.calls, tokens });
    case "no-mutation-tokens":
      return m.crewSpinNoteNoMutationTokens({ calls: trigger.calls, tokens });
    case "low-output-loop":
      return m.crewSpinNoteLowOutput({
        streak: trigger.streak ?? SPIN_LOOP_STREAK_LIMIT,
        limit: formatNumber(SPIN_LOW_OUTPUT_TOKEN_LIMIT),
        tokens,
      });
    case "repeated-shell-prefix":
      return m.crewSpinNoteRepeatedCommand({
        streak: trigger.streak ?? SPIN_LOOP_STREAK_LIMIT,
        prefix: trigger.prefix ?? "shell",
        tokens,
      });
  }
}

/**
 * Host supervisor owner for active zero-progress spin circuit breakers.
 * Follows the same safe-stop pattern as `CostLimits`, pausing the running turn
 * at a safe point and waking the first mate instead of raising a captain card.
 */
export class SpinBreakers {
  private readonly trackers = new Map<string, SpinTracker>();

  constructor(
    private readonly options: Pick<CrewSupervisorOptions, "tasks">,
    private readonly host: SpinBreakersHost,
  ) {}

  private trackerFor(taskId: string): SpinTracker {
    let tracker = this.trackers.get(taskId);
    if (!tracker) {
      tracker = new SpinTracker();
      this.trackers.set(taskId, tracker);
    }
    return tracker;
  }

  stateOf(taskId: string): SpinState | undefined {
    return this.trackers.get(taskId)?.snapshot();
  }

  noteCommandHint(taskId: string, callId: string, hint: ShellCommandHint): void {
    this.trackerFor(taskId).noteCommandHint(callId, hint);
  }

  noteForwardProgress(taskId: string): void {
    this.trackers.get(taskId)?.reset();
  }

  clear(taskId: string): void {
    this.trackers.delete(taskId);
  }

  onToolStart(task: TaskRuntime, callId: string, toolName: string): void {
    if (this.host.bypassesSupervision(task.id)) return;
    const trigger = this.trackerFor(task.id).onToolStart(callId, toolName);
    if (trigger) this.pauseForSpin(task, trigger);
  }

  onUsage(task: TaskRuntime, usage: FmUsage): void {
    if (this.host.bypassesSupervision(task.id)) return;
    const trigger = this.trackerFor(task.id).onUsage(usage);
    if (trigger) this.pauseForSpin(task, trigger);
  }

  onResponse(task: TaskRuntime, output: number): void {
    if (this.host.bypassesSupervision(task.id)) return;
    const trigger = this.trackerFor(task.id).onResponse(output);
    if (trigger) this.pauseForSpin(task, trigger);
  }

  private pauseForSpin(task: TaskRuntime, trigger: SpinTrigger): void {
    if (!task.turn.running || task.turn.closing || task.turn.pause) return;
    // A turn that just failed is read for its provider error and retry, never
    // paused: the failure is what the person hears, and Pi retries it itself.
    if (task.failedAt !== undefined && task.failedAt >= task.turnStartedAt) return;
    const session = task.session;
    if (!session) return;
    // Reset before pausing so a subsequent first-mate steer starts a clean window.
    this.trackerFor(task.id).reset();
    const at = this.host.now();
    task.turn.hold({ spin: true });
    this.options.tasks.note(task.id, spinTimelineNote(trigger), {
      news: true,
      feed: true,
      data: { spinBreaker: trigger },
    });
    const stopped = session.stopSafely ? session.stopSafely() : session.abort();
    void Promise.resolve(stopped).catch((caught: unknown) => {
      console.warn("[crew] a turn paused by a spin circuit breaker could not be stopped:", caught);
    });
    this.host.wakeFirstmate(task, trigger, at);
  }
}
