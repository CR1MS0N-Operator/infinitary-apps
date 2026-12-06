import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { before, diffHunks, sinceDiff } from "../scripts/affected-phone";

// Five times the fastest of five runs on a Mac, 1.3 s, for sixty cases each diffed three times by git
// (docs/test-cohorts.md, "Budgets").
vi.setConfig({ testTimeout: 10_000 });

// Fix 4 of the daily velocity review, the captain's "After a pass, let a phone request find its last pass itself and
// compare words and test edits only since that pass".
// Formal verification, property: for any set of edits to a real phone test file, some made before a pass and kept as
// they were, some revised, some added after it, the diff read after the pass keeps exactly the edits made or revised
// since the pass, and undoing it from the file now gives the file with only the proven edits applied, each removed line
// at its hunk's old start. Each case is diffed by git, as the chooser reads it.
describe("a diff read after a pass, over generated edits", () => {
  const original = readFileSync(
    "ios/Infinitary/InfinitaryUITests/PhoneJourney+Sample.swift",
    "utf8",
  ).split("\n");
  // Lines whose text appears once in the file, so a removal git reports is the one the case made.
  const once = original
    .map((line, at) => ({ line, at }))
    .filter(({ line }) => line.trim() && original.filter((each) => each === line).length === 1)
    .map(({ at }) => at);
  type Edit = { at: number; removed: number; added: string[] };
  const apply = (edits: Edit[]) => {
    const lines = [...original];
    for (const edit of [...edits].sort((a, b) => b.at - a.at))
      lines.splice(edit.at, edit.removed, ...edit.added);
    return lines.join("\n");
  };
  let folder = "";
  const path = "ios/Infinitary/InfinitaryUITests/PhoneJourney+Sample.swift";
  const diff = (from: string, to: string, fullIndex = false) => {
    writeFileSync(join(folder, "from"), from);
    writeFileSync(join(folder, "to"), to);
    let text = "";
    try {
      execFileSync(
        "git",
        [
          "diff",
          "--no-index",
          "-U0",
          "--no-renames",
          ...(fullIndex ? ["--full-index"] : []),
          "from",
          "to",
        ],
        { cwd: folder, encoding: "utf8" },
      );
    } catch (error) {
      // git diff --no-index ends with status 1 when the files differ.
      text = (error as { stdout: string }).stdout;
    }
    return text.replaceAll("a/from", `a/${path}`).replaceAll("b/to", `b/${path}`);
  };

  it("keeps the edits since the pass and rebuilds the file with only the proven ones", () => {
    folder = mkdtempSync(join(tmpdir(), "phone-since-pass-"));
    onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
    let seed = 20261203;
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed / 2 ** 31;
    };
    let unique = 0;
    const fresh = () => `        let probe${unique++} = "${unique}"`;
    for (let index = 0; index < 60; index++) {
      // Edits at distinct lines with at least two untouched lines between, so git reports each as its own hunk.
      const starts = once
        .filter(() => random() < 0.12)
        .filter((at, place, all) => place === 0 || at - all[place - 1]! > 3);
      const edits = starts
        .map((at): Edit & { kind: "proven" | "revised" | "new" } => {
          const kind = (["proven", "revised", "new"] as const)[Math.floor(random() * 3)]!;
          return {
            at,
            kind,
            removed: random() < 0.5 ? 1 : 0,
            added: Array.from(
              { length: Math.floor(random() * 3) + (random() < 0.5 ? 0 : 1) },
              fresh,
            ),
          };
        })
        .filter((edit) => edit.removed || edit.added.length);
      const atPass = edits.filter((edit) => edit.kind !== "new");
      const now = edits.map((edit) =>
        edit.kind === "revised" ? { ...edit, added: [...edit.added, fresh()] } : edit,
      );
      const proven = edits.filter((edit) => edit.kind === "proven");
      const base = original.join("\n");
      const changeDiff = diff(base, apply(now));
      const read = sinceDiff(
        changeDiff,
        diff(base, apply(atPass), true),
        diff(base, apply(now), true),
      );
      const hunks = diffHunks(read).get(path) ?? [];
      expect(hunks.length, `case ${index}`).toBe(now.length - proven.length);
      const rebuilt = before(apply(now), hunks);
      expect(rebuilt, `case ${index}`).toBe(apply(proven));
      // The words and generated-file readers read each removed line at its hunk's old start in the rebuilt file.
      const lines = rebuilt.split("\n");
      for (const hunk of hunks)
        expect(
          lines.slice(hunk.oldStart - 1, hunk.oldStart - 1 + hunk.removed.length),
          `case ${index}`,
        ).toEqual(hunk.removed);
    }
  });
});
