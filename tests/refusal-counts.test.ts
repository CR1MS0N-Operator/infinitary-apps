import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  formatReport,
  normalizeRefusal,
  scanSessionDirectories,
  scanSessionText,
  summarizeRefusals,
} from "../scripts/refusal-counts.ts";

// Intent: INF-9094 part 1 (`docs/agents-reach.md`, "The weekly audit", step 4) —
// count refused app-tool calls across Claude and Pi crewmate sessions, tracking
// retries that were refused again and reads before retry, and rank the costliest.

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function claudeToolUse(id: string, name: string, timestamp: string): string {
  return JSON.stringify({
    timestamp,
    message: {
      role: "assistant",
      content: [{ type: "tool_use", id, name, input: {} }],
    },
  });
}

function claudeToolResult(
  toolUseId: string,
  text: string,
  isError: boolean,
  timestamp: string,
): string {
  return JSON.stringify({
    timestamp,
    message: {
      role: "user",
      content: [{ type: "tool_result", tool_use_id: toolUseId, is_error: isError, content: text }],
    },
  });
}

function piToolCall(id: string, name: string, timestamp: string): string {
  return JSON.stringify({
    timestamp,
    message: {
      role: "assistant",
      content: [{ type: "toolCall", id, name, arguments: {} }],
    },
  });
}

function piToolResult(
  toolCallId: string,
  text: string,
  isError: boolean,
  timestamp: string,
): string {
  return JSON.stringify({
    timestamp,
    message: {
      role: "toolResult",
      toolCallId,
      isError,
      content: [{ type: "text", text }],
    },
  });
}

describe("refusal-counts", () => {
  it("scans Claude sessions for refused app-tool calls, read-before-retry, and refused retries", () => {
    const lines = [
      // Refused report -> reads tasks -> retries report and succeeds
      claudeToolUse("c1", "mcp__infinitary__report", "2026-12-03T10:00:00Z"),
      claudeToolResult(
        "c1",
        "Live validation refused: Read the current scenario revision before changing it.",
        true,
        "2026-12-03T10:00:01Z",
      ),
      claudeToolUse("c2", "mcp__infinitary__tasks", "2026-12-03T10:00:05Z"),
      claudeToolResult("c2", "task details", false, "2026-12-03T10:00:06Z"),
      claudeToolUse("c3", "mcp__infinitary__report", "2026-12-03T10:00:10Z"),
      claudeToolResult("c3", "Recorded.", false, "2026-12-03T10:00:11Z"),
      // Refused emit_card -> retries immediately -> refused again
      claudeToolUse("c4", "mcp__infinitary__emit_card", "2026-12-03T10:01:00Z"),
      claudeToolResult("c4", "Unknown card card-abc123.", true, "2026-12-03T10:01:01Z"),
      claudeToolUse("c5", "mcp__infinitary__emit_card", "2026-12-03T10:01:05Z"),
      claudeToolResult("c5", "Unknown card card-def456.", true, "2026-12-03T10:01:06Z"),
      // Built-in and non-Infinitary MCP tool errors are ignored
      claudeToolUse("c6", "Bash", "2026-12-03T10:02:00Z"),
      claudeToolResult("c6", "exit code 1", true, "2026-12-03T10:02:01Z"),
      claudeToolUse("c7", "mcp__other__query", "2026-12-03T10:02:05Z"),
      claudeToolResult("c7", "forbidden", true, "2026-12-03T10:02:06Z"),
    ].join("\n");

    const events = scanSessionText(lines, { task: "task-1", file: "s1.jsonl" });
    expect(events).toHaveLength(3);

    expect(events[0]).toMatchObject({
      tool: "report",
      retried: true,
      refusedAgain: false,
      readBeforeRetry: true,
      between: ["tasks"],
    });
    expect(events[1]).toMatchObject({
      tool: "emit_card",
      retried: true,
      refusedAgain: true,
      readBeforeRetry: false,
    });
    expect(events[2]).toMatchObject({
      tool: "emit_card",
      retried: false,
      refusedAgain: false,
      readBeforeRetry: false,
    });
  });

  it("scans Pi sessions for refused app-tool calls and respects the time window", () => {
    const lines = [
      // Outside window (too old)
      piToolCall("p0", "prepare_change", "2026-11-20T08:00:00Z"),
      piToolResult("p0", "Story refused: stale base.", true, "2026-11-20T08:00:01Z"),
      // Inside window: refused -> file read -> refused again
      piToolCall("p1", "prepare_change", "2026-12-04T09:00:00Z"),
      piToolResult(
        "p1",
        '[{"code":"invalid_format","path":["views",0,"after",0,"captureHead"],"message":"Invalid"}]',
        true,
        "2026-12-04T09:00:01Z",
      ),
      piToolCall("p2", "read", "2026-12-04T09:00:05Z"),
      piToolResult("p2", "file content", false, "2026-12-04T09:00:06Z"),
      piToolCall("p3", "prepare_change", "2026-12-04T09:00:10Z"),
      piToolResult(
        "p3",
        '[{"code":"invalid_format","path":["views",1,"after",0,"captureHead"],"message":"Invalid"}]',
        true,
        "2026-12-04T09:00:11Z",
      ),
      // Built-in Pi tool error is ignored
      piToolCall("p4", "bash", "2026-12-04T09:00:20Z"),
      piToolResult("p4", "command failed", true, "2026-12-04T09:00:21Z"),
    ].join("\n");

    const events = scanSessionText(lines, {
      task: "task-2",
      file: "s2.jsonl",
      sinceMs: Date.parse("2026-12-01T00:00:00Z"),
    });
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({
      tool: "prepare_change",
      retried: true,
      refusedAgain: true,
      readBeforeRetry: true,
      between: ["read"],
    });
    expect(normalizeRefusal(events[0]?.response ?? "")).toBe(
      "zod: invalid_format:views.N.after.N.captureHead",
    );
    expect(normalizeRefusal(events[1]?.response ?? "")).toBe(
      "zod: invalid_format:views.N.after.N.captureHead",
    );
  });

  it("ranks costliest refusals across crewmates/ and work/tasks/ and excludes non-app errors", () => {
    const root = mkdtempSync(join(tmpdir(), "refusal-counts-"));
    tempDirs.push(root);

    const claudeDir = join(root, "crewmates", "t-aaa", "sessions");
    const piDir = join(root, "work", "tasks", "t-bbb", "sessions");
    mkdirSync(claudeDir, { recursive: true });
    mkdirSync(piDir, { recursive: true });

    writeFileSync(
      join(claudeDir, "session.jsonl"),
      [
        claudeToolUse("a1", "mcp__infinitary__report", "2026-12-04T12:00:00Z"),
        claudeToolResult(
          "a1",
          "Live validation refused: Read the current scenario revision before changing it.",
          true,
          "2026-12-04T12:00:01Z",
        ),
        claudeToolUse("a2", "mcp__infinitary__tasks", "2026-12-04T12:00:02Z"),
        claudeToolResult("a2", "ok", false, "2026-12-04T12:00:03Z"),
        claudeToolUse("a3", "mcp__infinitary__report", "2026-12-04T12:00:04Z"),
        claudeToolResult("a3", "ok", false, "2026-12-04T12:00:05Z"),
        // Non-app transport refusal should be excluded from ranking
        claudeToolUse("a4", "mcp__infinitary__emit_card", "2026-12-04T12:00:06Z"),
        claudeToolResult("a4", "Tool call interrupted", true, "2026-12-04T12:00:07Z"),
      ].join("\n"),
    );

    writeFileSync(
      join(piDir, "session.jsonl"),
      [
        piToolCall("b1", "report", "2026-12-04T13:00:00Z"),
        piToolResult(
          "b1",
          "Live validation refused: Read the current scenario revision before changing it.",
          true,
          "2026-12-04T13:00:01Z",
        ),
        piToolCall("b2", "read", "2026-12-04T13:00:02Z"),
        piToolResult("b2", "ok", false, "2026-12-04T13:00:03Z"),
        piToolCall("b3", "report", "2026-12-04T13:00:04Z"),
        piToolResult("b3", "ok", false, "2026-12-04T13:00:05Z"),
        piToolCall("b4", "emit_card", "2026-12-04T13:01:00Z"),
        piToolResult("b4", "Unknown card card-9999.", true, "2026-12-04T13:01:01Z"),
      ].join("\n"),
    );

    const report = scanSessionDirectories([join(root, "crewmates"), join(root, "work", "tasks")], {
      sinceMs: Date.parse("2026-12-01T00:00:00Z"),
      top: 10,
    });

    expect(report.filesScanned).toBe(2);
    expect(report.totalRefusals).toBe(4);
    expect(report.excludedNonAppRefusals).toBe(1);
    expect(report.appRefusals).toBe(3);
    expect(report.tasksAffected).toBe(2);
    expect(report.top).toHaveLength(2);
    expect(report.top[0]).toMatchObject({
      tool: "report",
      refusals: 2,
      tasks: 2,
      retried: 2,
      refusedAgain: 0,
      readBeforeRetry: 2,
      estimatedExtraCalls: 4,
    });
    expect(report.top[1]).toMatchObject({
      tool: "emit_card",
      refusals: 1,
      tasks: 1,
      estimatedExtraCalls: 1,
    });

    const formatted = formatReport(report);
    expect(formatted).toContain("Top 2 costliest refusals:");
    expect(formatted).toContain("[report] cost=4 refusals=2 tasks=2");
  });

  it("summarizes empty event lists cleanly", () => {
    const report = summarizeRefusals([]);
    expect(report.appRefusals).toBe(0);
    expect(report.top).toEqual([]);
    expect(formatReport(report)).toContain("No refused app-tool calls found in this window.");
  });
});
