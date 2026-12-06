import type { ExtensionToolContext } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { JobManager } from "../jobs/jobManager";
import { initOverflowDir } from "../overflow";
import { createEventBashTool, type EventBashInput } from "./bashTool";
import { MAX_TOOL_RESULT_BYTES } from "./toolResultCap";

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
      {} as ExtensionToolContext,
    );
    expect(ran).toEqual([{ command: "pnpm test" }]);
    expect(result.content).toEqual([{ type: "text", text: "exit 0\nok" }]);
  });

  // SCR-533: cap oversized single bash results to 48 KB UTF-8 bytes.
  it("caps oversized synchronous bash output (including multi-byte UTF-8) to <= 48 KB", async () => {
    const oversized = `${"中".repeat(32_000)}\nFINAL_DIAGNOSTIC_LINE`; // ~96 KB UTF-8
    const tool = createEventBashTool(async () => ({
      kind: "done",
      exitCode: 1,
      output: oversized,
    }));

    const result = await tool.execute(
      "c2",
      { command: "cat huge.log" },
      undefined,
      undefined,
      {} as ExtensionToolContext,
    );
    const text = (result.content[0] as { type: "text"; text: string }).text;
    expect(Buffer.byteLength(text, "utf8")).toBeLessThanOrEqual(MAX_TOOL_RESULT_BYTES);
    expect(text.startsWith("exit 1\n")).toBe(true);
    expect(text).toContain("Output truncated to 49152 bytes");
    expect(text.endsWith("FINAL_DIAGNOSTIC_LINE")).toBe(true);
    expect(text).not.toContain("\uFFFD");
  });

  it("caps oversized background job receipts to <= 48 KB", async () => {
    const hugeTail = `${"🚀".repeat(16_000)}\nTAIL_END`; // ~64 KB UTF-8
    const tool = createEventBashTool(async () => ({
      kind: "job",
      jobId: "job-99",
      tail: hugeTail,
    }));

    const result = await tool.execute(
      "c3",
      { command: "pnpm test", background: true },
      undefined,
      undefined,
      {} as ExtensionToolContext,
    );
    const text = (result.content[0] as { type: "text"; text: string }).text;
    expect(Buffer.byteLength(text, "utf8")).toBeLessThanOrEqual(MAX_TOOL_RESULT_BYTES);
    expect(text.startsWith("Still running as background job job-99;")).toBe(true);
    expect(text).toContain("Output truncated to 49152 bytes");
    expect(text.endsWith("TAIL_END")).toBe(true);
    expect(text).not.toContain("\uFFFD");
  });

  it("caps a real JobManager shell command emitting >96 KB of multi-byte UTF-8 output to <= 48 KB", async () => {
    const cwd = scratchDir("fm-bash-cap-");
    initOverflowDir(scratchDir("fm-bash-overflow-"));
    const jobs = new JobManager({ onExit: () => {} });
    const tool = createEventBashTool((input) =>
      jobs.run({
        ownerId: "task-bash-cap",
        command: input.command,
        cwd,
      }),
    );

    try {
      const result = await tool.execute(
        "c4",
        { command: `node -e 'process.stdout.write("中".repeat(40000) + "\\nREAL_TAIL_OK")'` },
        undefined,
        undefined,
        {} as ExtensionToolContext,
      );
      const text = (result.content[0] as { type: "text"; text: string }).text;
      expect(Buffer.byteLength(text, "utf8")).toBeLessThanOrEqual(MAX_TOOL_RESULT_BYTES);
      expect(text.startsWith("exit 0\n")).toBe(true);
      expect(text.endsWith("REAL_TAIL_OK")).toBe(true);
      expect(text).not.toContain("\uFFFD");
    } finally {
      jobs.killForOwner("task-bash-cap");
    }
  });
});
