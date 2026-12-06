import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionToolContext } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { createCappedReadToolDefinition, fencedPiReadTools } from "./fencedTools";
import { MAX_TOOL_RESULT_BYTES } from "./toolResultCap";

function textOf(result: { content: Array<{ type: string; text?: string }> }): string {
  const block = result.content.find((entry) => entry.type === "text");
  return block?.text ?? "";
}

describe("crewmate capped read tool (SCR-533)", () => {
  it("caps a 270 KB multi-line file read to <= 48 KB and supports offset continuation", async () => {
    const cwd = scratchDir("fm-read-cap-");
    const lines = Array.from(
      { length: 300 },
      (_, i) => `line-${String(i + 1).padStart(3, "0")}:${"a".repeat(950)}`,
    );
    writeFileSync(join(cwd, "large.log"), lines.join("\n"), "utf8");

    const read = createCappedReadToolDefinition(cwd);
    const first = await read.execute(
      "r1",
      { path: "large.log" },
      undefined,
      undefined,
      {} as ExtensionToolContext,
    );
    const firstText = textOf(first);
    expect(Buffer.byteLength(firstText, "utf8")).toBeLessThanOrEqual(MAX_TOOL_RESULT_BYTES);
    const match = /Use offset=(\d+) to continue\./.exec(firstText);
    expect(match).not.toBeNull();
    const nextOffset = Number(match?.[1]);
    expect(nextOffset).toBeGreaterThan(1);
    expect(firstText).toContain("line-001:");
    expect(firstText).not.toContain(`line-${String(nextOffset).padStart(3, "0")}:`);

    // Following offset= advances cleanly to the next slice.
    const second = await read.execute(
      "r2",
      { path: "large.log", offset: nextOffset },
      undefined,
      undefined,
      {} as ExtensionToolContext,
    );
    const secondText = textOf(second);
    expect(Buffer.byteLength(secondText, "utf8")).toBeLessThanOrEqual(MAX_TOOL_RESULT_BYTES);
    expect(secondText).toContain(`line-${String(nextOffset).padStart(3, "0")}:`);
  });

  it("caps a 49 KB single-line multi-byte UTF-8 file to <= 48 KB without splitting characters", async () => {
    const cwd = scratchDir("fm-read-cap-utf8-");
    // 49.6 KB on a single line (below Pi's 50 KB line threshold, above our 48 KB cap).
    const singleLine = "🚀".repeat(12_700);
    expect(Buffer.byteLength(singleLine, "utf8")).toBe(50_800);
    writeFileSync(join(cwd, "wide.txt"), singleLine, "utf8");

    const read = createCappedReadToolDefinition(cwd);
    const result = await read.execute(
      "r3",
      { path: "wide.txt" },
      undefined,
      undefined,
      {} as ExtensionToolContext,
    );
    const text = textOf(result);
    expect(Buffer.byteLength(text, "utf8")).toBeLessThanOrEqual(MAX_TOOL_RESULT_BYTES);
    expect(text).toContain("Line 1 truncated");
    expect(text).toContain("Use offset=2 for the next line");
    // Valid UTF-8 round-trip: re-encoding must match identically with no replacement chars.
    expect(Buffer.from(text, "utf8").toString("utf8")).toBe(text);
    expect(text).not.toContain("\uFFFD");
  });

  it("applies the 48 KB cap and working-copy fence together in fencedPiReadTools", async () => {
    const cwd = scratchDir("fm-fenced-cap-");
    const outside = scratchDir("fm-fenced-out-");
    const lines = Array.from(
      { length: 280 },
      (_, i) => `row-${String(i + 1).padStart(3, "0")}:${"b".repeat(1000)}`,
    );
    writeFileSync(join(cwd, "big.txt"), lines.join("\n"), "utf8");
    writeFileSync(join(outside, "secret.txt"), "nope", "utf8");

    const read = fencedPiReadTools(cwd).find((tool) => tool.name === "read");
    expect(read).toBeDefined();
    const inside = await read?.execute(
      "r4",
      { path: "big.txt" },
      undefined,
      undefined,
      {} as ExtensionToolContext,
    );
    const text = textOf(inside as { content: Array<{ type: string; text?: string }> });
    expect(Buffer.byteLength(text, "utf8")).toBeLessThanOrEqual(MAX_TOOL_RESULT_BYTES);
    expect(text).toContain("Use offset=");

    await expect(
      read?.execute(
        "r5",
        { path: join(outside, "secret.txt") },
        undefined,
        undefined,
        {} as ExtensionToolContext,
      ),
    ).rejects.toThrow("is outside this task's working copy");
  });
});
