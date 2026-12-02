import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { SessionSpec } from "../session/session";
import { CompositionStore } from "../storage/compositionStore";
import { openInMemoryDatabase } from "../storage/db";
import { compositionOf } from "./launchComposition";
import { createCrewmateResourceLoader } from "./piResourceLoader";

/**
 * The composition snapshot a launch assembles: the same resource loader
 * and tool list the session opens with, over a real scratch working copy.
 */

function spec(cwd: string, tools: SessionSpec["tools"]): SessionSpec {
  return {
    machine: "local",
    owner: "t-compose",
    cwd,
    binding: { backend: "pi", runtime: undefined as never },
    thinking: { level: "medium" },
    instructions: { base: "the base prompt" },
    builtins: "coding",
    tools,
    shape: { turns: "one" },
    model: { provider: "anthropic", id: "claude-fable-5-1" },
  };
}

describe("compositionOf", () => {
  it("records the prompt, instruction file, skill and tool schemas by byte size", async () => {
    const cwd = scratchDir("infinitary-composition-");
    writeFileSync(join(cwd, "AGENTS.md"), "# the project's instructions\n");
    const skillDir = join(cwd, ".claude", "skills", "meter");
    mkdirSync(skillDir, { recursive: true });
    const skillText = "---\nname: meter\ndescription: reads meters\n---\n# Meter\n";
    writeFileSync(join(skillDir, "SKILL.md"), skillText);
    const loader = createCrewmateResourceLoader("the base prompt", undefined, { cwd });
    await loader.reload();
    const launch = compositionOf(
      spec(cwd, []),
      loader,
      [
        {
          name: "read_file",
          label: "Read",
          description: "reads a file",
          parameters: { type: "object", properties: {} },
          execute: async () => ({ content: [], details: {} }),
        } as never,
      ],
      ["read", "bash"],
    );
    const byKind = (kind: string) => launch.parts.filter((part) => part.kind === kind);
    const prompt = byKind("prompt")[0];
    expect(prompt).toBeDefined();
    expect(prompt?.bytes).toBe(Buffer.byteLength("the base prompt", "utf8"));
    expect(prompt?.text).toBe("the base prompt");
    const instructions = byKind("instructions");
    expect(instructions).toHaveLength(1);
    expect(instructions[0]?.text).toBe("# the project's instructions\n");
    expect(instructions[0]?.bytes).toBe(
      Buffer.byteLength("# the project's instructions\n", "utf8"),
    );
    const skill = byKind("skill").find((part) => part.name === "meter");
    expect(skill?.bytes).toBe(Buffer.byteLength(skillText, "utf8"));
    const tool = byKind("tool").find((part) => part.name === "read_file");
    expect(tool?.bytes).toBeGreaterThan(0);
    expect(tool?.text).toContain("reads a file");
    // The coding builtins are recorded with the real schemas Pi serves them under.
    const builtinParts = byKind("tool").filter(
      (part) => part.name === "read" || part.name === "bash",
    );
    expect(builtinParts.map((part) => part.name).sort()).toEqual(["bash", "read"]);
    for (const builtin of builtinParts) {
      expect(builtin.bytes).toBeGreaterThan(0);
      expect(builtin.text).toContain('"type":"object"');
    }
    expect(launch.provider).toBe("anthropic");
    expect(launch.model).toBe("claude-fable-5-1");
    expect(launch.resumed).toBeNull();
  });

  it("records a working copy with no instructions or skills without throwing", async () => {
    const cwd = scratchDir("infinitary-composition-empty-");
    const loader = createCrewmateResourceLoader("the base prompt", undefined, { cwd });
    await loader.reload();
    const launch = compositionOf(spec(cwd, []), loader, [], []);
    expect(launch.parts.filter((part) => part.kind === "instructions")).toHaveLength(0);
    expect(launch.parts.filter((part) => part.kind === "skill")).toHaveLength(0);
    expect(launch.parts.filter((part) => part.kind === "prompt")).toHaveLength(1);
  });
});

describe("CompositionStore", () => {
  it("writes one row per launch, readable through v_composition_v1", () => {
    const db = openInMemoryDatabase();
    const store = new CompositionStore(db);
    store.record(
      "t-compose",
      {
        backend: "pi",
        provider: "anthropic",
        model: "claude-fable-5-1",
        resumed: null,
        parts: [
          {
            kind: "prompt",
            name: "",
            bytes: 15,
            sha256: "0".repeat(64),
            text: "the base prompt",
          },
        ],
      },
      1_000,
    );
    const rows = db
      .prepare("SELECT * FROM v_composition_v1 WHERE task_id = 't-compose'")
      .all() as Record<string, unknown>[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      task_id: "t-compose",
      at: 1_000,
      backend: "pi",
      provider: "anthropic",
      model: "claude-fable-5-1",
      resumed: null,
    });
    const parts = JSON.parse(String(rows[0]?.composition_json)) as { kind: string; text: string }[];
    expect(parts[0]).toMatchObject({ kind: "prompt", text: "the base prompt", bytes: 15 });
    db.close();
  });

  it("holds each repeated part text once, while every launch reassembles it", () => {
    const db = openInMemoryDatabase();
    const store = new CompositionStore(db);
    const parts = [
      {
        kind: "prompt" as const,
        name: "",
        bytes: 15,
        sha256: "0".repeat(64),
        text: "the base prompt",
      },
      { kind: "tool" as const, name: "read", bytes: 4, sha256: "1".repeat(64), text: "tool" },
    ];
    for (const at of [1_000, 2_000]) {
      store.record(
        "t-compose",
        { backend: "pi", provider: null, model: null, resumed: null, parts },
        at,
      );
    }
    expect(
      (db.prepare("SELECT COUNT(*) AS count FROM composition_parts").get() as { count: number })
        .count,
    ).toBe(2);
    expect(
      (db.prepare("SELECT COUNT(*) AS count FROM composition_snapshots").get() as { count: number })
        .count,
    ).toBe(2);
    const rows = db
      .prepare(
        "SELECT composition_json FROM v_composition_v1 WHERE task_id = 't-compose' ORDER BY at",
      )
      .all() as { composition_json: string }[];
    for (const row of rows) {
      const assembled = JSON.parse(row.composition_json) as {
        kind: string;
        name: string;
        text: string;
      }[];
      expect(assembled).toHaveLength(2);
      expect(assembled[0]).toMatchObject({ kind: "prompt", text: "the base prompt" });
      expect(assembled[1]).toMatchObject({ kind: "tool", name: "read", text: "tool" });
    }
    db.close();
  });
});
