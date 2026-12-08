import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  FREEHAND_TOOL_NAMES,
  freehandInstructions,
  freehandNotesFile,
  freehandTools,
} from "./lean";

describe("the lean Freehand spawn", () => {
  it("keeps only the card, report and change tools", () => {
    const tools = [
      { name: "emit_card" },
      { name: "tasks" },
      { name: "report" },
      { name: "reply" },
      { name: "check_change" },
      { name: "github_write" },
    ];
    expect(freehandTools(tools).map((tool) => tool.name)).toEqual([
      "emit_card",
      "report",
      "check_change",
    ]);
    expect(FREEHAND_TOOL_NAMES).toContain("open_change");
    expect(FREEHAND_TOOL_NAMES).toContain("show_merge_card");
  });

  it("keeps the notes file in the session folder beside the record", () => {
    expect(freehandNotesFile("/home/crew/sessions")).toBe(join("/home/crew/sessions", "notes.md"));
  });

  it("writes a prompt of about two hundred words naming its notes file and stop rule", () => {
    const notes = "/home/crew/sessions/notes.md";
    const prompt = freehandInstructions({ notesFile: notes, workBranch: "inf/lean-spawn" });
    const words = prompt.split(/\s+/).filter(Boolean).length;
    expect(words).toBeGreaterThan(150);
    expect(words).toBeLessThan(260);
    expect(prompt).toContain(notes);
    expect(prompt).toContain("inf/lean-spawn");
    expect(prompt).toContain("no background job of yours may keep running");
    expect(prompt).toContain("emit_card");
    expect(prompt).toContain("report");
    expect(prompt).toContain("Consent gates still hold");
  });
});
