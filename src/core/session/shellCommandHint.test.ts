/**
 * Shell command hint classification and backend event emission (SCR-533):
 * verifies that Pi and Claude event normalizers emit owner-only
 * `tool_command_hint` events for `git commit` and polling prefixes (`sleep`,
 * `tail`, `ps`) without leaking raw command text into broadcast `FmEvent`s.
 */
import { describe, expect, it } from "vitest";
import { createNormalizerState, fmEventsFromClaudeMessage } from "../claude/claudeEvents";
import { fmEventsFromPiEvent, seatEventsFromPiEvent } from "../pi/piEvents";
import {
  classifyShellCommand,
  extractShellCommand,
  isShellToolName,
  normalizeToolName,
} from "./shellCommandHint";

describe("shellCommandHint", () => {
  it("detects git commit across simple, chained, env-prefixed, and flag-bearing commands", () => {
    expect(classifyShellCommand('git commit -m "fix: thing"')).toEqual({ gitCommit: true });
    expect(classifyShellCommand("git add -A && git commit -m 'done'")).toEqual({
      gitCommit: true,
    });
    expect(classifyShellCommand("GIT_AUTHOR_NAME=a git -C repo commit --amend")).toEqual({
      gitCommit: true,
    });
    expect(classifyShellCommand('echo "git commit"')).toBeUndefined();
    expect(classifyShellCommand("git status")).toBeUndefined();
  });

  it("detects leading sleep, tail, and ps polling prefixes", () => {
    expect(classifyShellCommand("sleep 240; echo t")).toEqual({ shellPrefix: "sleep" });
    expect(classifyShellCommand("LC_ALL=C /usr/bin/tail -n 50 rounds.log")).toEqual({
      shellPrefix: "tail",
    });
    expect(classifyShellCommand("ps -eo pid,cmd | grep vitest")).toEqual({ shellPrefix: "ps" });
    expect(classifyShellCommand("pnpm test")).toBeUndefined();
    expect(classifyShellCommand("sleep 1 && git commit -m ok")).toEqual({
      gitCommit: true,
      shellPrefix: "sleep",
    });
  });

  it("normalizes tool names and extracts command strings across backends", () => {
    expect(normalizeToolName("default_api:run_command")).toBe("run_command");
    expect(normalizeToolName("mcp__infinitary__note_progress")).toBe("note_progress");
    expect(isShellToolName("bash")).toBe(true);
    expect(isShellToolName("Bash")).toBe(true);
    expect(isShellToolName("default_api:run_command")).toBe(true);
    expect(isShellToolName("read")).toBe(false);
    expect(extractShellCommand({ command: "sleep 5" })).toBe("sleep 5");
    expect(extractShellCommand({ CommandLine: "ps aux" })).toBe("ps aux");
    expect(extractShellCommand({})).toBeUndefined();
  });

  it("emits owner-only tool_command_hint from Pi session events and never in FmEvent", () => {
    const raw = {
      type: "tool_execution_start",
      toolCallId: "c1",
      toolName: "bash",
      args: { command: "sleep 240; echo t" },
    };
    const fm = fmEventsFromPiEvent(raw, "t1");
    expect(fm).toEqual([{ type: "tool_start", taskId: "t1", callId: "c1", toolName: "bash" }]);

    const session = seatEventsFromPiEvent(raw, "t1");
    expect(session[0]).toEqual({
      type: "tool_command_hint",
      callId: "c1",
      toolName: "bash",
      shellPrefix: "sleep",
    });
    expect(session[1]).toEqual({
      type: "tool_start",
      taskId: "t1",
      callId: "c1",
      toolName: "bash",
    });
  });

  it("emits commandHints from Claude tool_use blocks and keeps FmEvent clean", () => {
    const state = createNormalizerState();
    const res = fmEventsFromClaudeMessage(
      {
        type: "assistant",
        message: {
          content: [
            {
              type: "tool_use",
              id: "tu_1",
              name: "Bash",
              input: { command: 'git commit -m "feat: breaker"' },
            },
          ],
        },
      },
      "t1",
      state,
    );
    expect(res.events).toEqual([
      { type: "tool_start", taskId: "t1", callId: "tu_1", toolName: "Bash" },
    ]);
    expect(res.commandHints).toEqual([
      { type: "tool_command_hint", callId: "tu_1", toolName: "Bash", gitCommit: true },
    ]);
  });

  it("counts one Claude response per assistant message, only the turn's own and never an error", () => {
    const state = createNormalizerState();
    const responses = (res: { response?: { type: string } }) =>
      res.response ? [res.response] : [];
    const assistant = (fields: Record<string, unknown>) =>
      fmEventsFromClaudeMessage({ type: "assistant", ...fields }, "t1", state);

    expect(
      responses(
        assistant({
          message: { content: [], usage: { input_tokens: 900, output_tokens: 40 } },
        }),
      ),
    ).toEqual([{ type: "response_measured", output: 40 }]);
    // A subagent's reply belongs to its own work, not this turn's run.
    expect(
      responses(
        assistant({
          parent_tool_use_id: "toolu_1",
          message: { content: [], usage: { input_tokens: 900, output_tokens: 12 } },
        }),
      ),
    ).toEqual([]);
    // An API error message measured no reply.
    expect(
      responses(
        assistant({
          error: "overloaded",
          message: { content: [], usage: { input_tokens: 900, output_tokens: 0 } },
        }),
      ),
    ).toEqual([]);
  });
});
