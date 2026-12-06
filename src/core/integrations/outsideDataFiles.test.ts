import { mkdirSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fencedAnswer } from "@shared/outsideData";
import { outsideDataDeletedNote } from "@shared/savedOutsideData";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { encodeClaudeProjectDir } from "../claude/claudeTranscript";
import { ClaudeFiles, rewrite } from "./outsideDataFiles";

const SESSION = "b0cd136b-1ae0-4fc3-b4e1-3c8a17807411";

// docs/task-retention.md, "Words from outside": words from outside go from
// Claude's own files too. Each Claude account keeps its sessions in a folder
// of its own, and a conversation moved between accounts leaves a copy in
// each (docs/claude-client.md), so every copy must be found.
describe("the Claude client's files of a session", () => {
  function world() {
    const home = scratchDir("fm-claude-files-");
    const cwd = join(home, "worktrees", "task-1");
    const place = (folder: string) => {
      const dir = join(home, folder, "projects", encodeClaudeProjectDir(cwd));
      mkdirSync(join(dir, SESSION, "tool-results"), { recursive: true });
      writeFileSync(join(dir, `${SESSION}.jsonl`), "{}\n");
      writeFileSync(join(dir, SESSION, "tool-results", "toolu_01.txt"), "spilled output");
      return dir;
    };
    const moved = place(".claude-infinitary-one");
    const kept = place(".claude-infinitary-two");
    const folders = [".claude", ".claude-infinitary-one", ".claude-infinitary-two"].map((name) =>
      join(home, name),
    );
    const expected = [moved, kept].flatMap((dir) => [
      join(dir, `${SESSION}.jsonl`),
      join(dir, SESSION, "tool-results", "toolu_01.txt"),
    ]);
    return { cwd, folders, expected };
  }

  it("finds the transcript and its outputs in every account's folder, for one conversation", () => {
    const { cwd, folders, expected } = world();
    expect(new ClaudeFiles(folders, false).filesOf(SESSION, cwd).sort()).toEqual(expected.sort());
  });

  it("finds the same copies on a full pass that lists the folders once", () => {
    const { cwd, folders, expected } = world();
    expect(new ClaudeFiles(folders, true).filesOf(SESSION, cwd).sort()).toEqual(expected.sort());
  });
});

// Each login folder a conversation left keeps a frozen copy of its
// transcript, and the live copy is the one written last (docs/claude-client.md,
// "Moving work between Claude accounts"), so a scrub must not date a frozen
// copy newer than the live one.
describe("replacing due words in a Claude transcript", () => {
  it("keeps the file's times, so a frozen copy stays older than the live one", () => {
    const day = 24 * 60 * 60 * 1000;
    const read = Date.UTC(2026, 8, 20, 16, 5);
    const now = read + 31 * day;
    const note = outsideDataDeletedNote("Gmail and Calendar content");
    const answer = fencedAnswer("Invoice 2214 for the October shoot, from Lena", {
      label: "google-data",
      value: "6b1f0c9e2a4d7385",
      at: read,
    });
    const line = JSON.stringify({
      type: "user",
      message: {
        role: "user",
        content: [
          { tool_use_id: "toolu_01", type: "tool_result", content: answer, is_error: false },
        ],
      },
      uuid: "20a0d61d-9631-49d0-aff2-69f6f2579bd7",
      timestamp: new Date(read).toISOString(),
      sessionId: SESSION,
    });
    const frozen = join(scratchDir("fm-claude-frozen-"), `${SESSION}.jsonl`);
    writeFileSync(frozen, `${line}\n`);
    const writtenAt = new Date(read + day);
    utimesSync(frozen, writtenAt, writtenAt);

    const replaced = rewrite(
      frozen,
      { due: (label, at) => label === "google-data" && at <= now - 30 * day, note: () => note },
      [],
    );

    expect(replaced).toBe(1);
    expect(readFileSync(frozen, "utf8")).not.toContain("Lena");
    expect(statSync(frozen).mtimeMs).toBe(writtenAt.getTime());
  });
});
