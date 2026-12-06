import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { readSessionDelta, type SessionDeltaTail } from "./sessionReader";

/**
 * The rule SCR-476's diagnosis leaves us with, for any session record and any
 * way its bytes arrive: a whole line that is one JSON object is visited once,
 * at the byte past its newline, in the order the bytes hold it, and a whole
 * line that is not one is passed over and named once. Which lines a case
 * holds, and where its bytes are cut between reads, are what each case
 * varies; the expected visits come from the case's own plan, never from the
 * reader.
 */
const SEED = 4476;
const CASES = 30;

function random(seed: number) {
  let state = seed;
  return (n: number) => {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    // The high bits: the low bits of this generator repeat with a short period.
    return (state >>> 16) % n;
  };
}

type Line = { kind: "object" | "blank" | "not-json" | "not-an-object"; text: string; id?: string };

/** A line as a session record of either dialect holds it, or a shape it must pass over. */
function lineAt(caseIndex: number, index: number, choose: (n: number) => number): Line {
  const id = `m${caseIndex}-${index}`;
  switch (choose(6)) {
    case 0:
    case 1:
    case 2:
      return {
        kind: "object",
        id,
        text: JSON.stringify({
          type: "message",
          id,
          message: {
            role: index % 2 ? "user" : "assistant",
            content: `text ${"x".repeat(choose(40))}`,
          },
        }),
      };
    case 3:
      return { kind: "blank", text: choose(2) ? "" : "  " };
    case 4:
      // The shape found on disk: a line cut mid-string, then a second object begun.
      return {
        kind: "not-json",
        text: `{"type":"message","id":"${id}","message":{"role":"user","con${JSON.stringify({ type: "message", id: `after-${id}` }).slice(0, 20)}`,
      };
    default:
      // Valid JSON that is not a session record's object.
      return { kind: "not-an-object", text: choose(2) ? "[1,2,3]" : JSON.stringify(`text ${id}`) };
  }
}

/** Each whole line's end byte, counted from the plan's own bytes. */
function plannedEnds(lines: readonly Line[]): number[] {
  let at = 0;
  return lines.map((line) => (at += Buffer.byteLength(`${line.text}\n`)));
}

describe("a session record's lines read back through a byte cursor", () => {
  it("visits every whole JSON object once, in order, and names each line it cannot read once", () => {
    const choose = random(SEED);
    for (let caseIndex = 0; caseIndex < CASES; caseIndex += 1) {
      const lines: Line[] = [];
      const count = 1 + choose(12);
      for (let index = 0; index < count; index += 1) lines.push(lineAt(caseIndex, index, choose));
      const text = lines.map((line) => `${line.text}\n`).join("");
      const ends = plannedEnds(lines);
      const expected = lines
        .map((line, index) =>
          line.kind === "not-json" || line.kind === "not-an-object"
            ? null
            : `${line.id ?? ""}@${ends[index]}`,
        )
        .filter((visit): visit is string => visit !== null);
      const unreadable = lines.filter(
        (line) => line.kind === "not-json" || line.kind === "not-an-object",
      ).length;

      const path = join(
        scratchDir("infinitary-session-delta-property-"),
        `case-${caseIndex}.jsonl`,
      );
      writeFileSync(path, "");
      const visits: string[] = [];
      const warnings: string[] = [];
      const warn = console.warn;
      console.warn = (...args: unknown[]) => {
        warnings.push(args.map(String).join(" "));
      };
      try {
        // The store's own shape: one retained tail across reads, and the
        // checkpoint it commits is the end of the last whole line read. Some
        // reads begin after a restart, which keeps only the committed cursor:
        // the retained pieces are gone with the process, so the unfinished
        // line is read again from its first byte once its newline arrives.
        let tail: SessionDeltaTail = { offset: 0, pieces: [] };
        let cursor = 0;
        let written = 0;
        while (written < text.length) {
          // Write where this read happens to stop, so a line can be torn.
          const take = 1 + choose(24);
          const next = text.slice(written, written + take);
          appendFileSync(path, next, "utf8");
          written += next.length;
          if (choose(4) === 0) tail = { offset: cursor, pieces: [] };
          const work = readSessionDelta(
            path,
            cursor,
            (entry, end) => {
              visits.push(`${typeof entry.id === "string" ? entry.id : ""}@${end}`);
            },
            tail,
          );
          expect(work.end).toBeLessThanOrEqual(Buffer.byteLength(text.slice(0, written)));
          cursor = work.end;
        }
        // Once the file is whole, a scan from the committed checkpoint reads
        // nothing: the checkpoint reached past every line, readable or not.
        const after: string[] = [];
        const final = readSessionDelta(
          path,
          cursor,
          (entry, end) => after.push(`${typeof entry.id === "string" ? entry.id : ""}@${end}`),
          { offset: cursor, pieces: [] },
        );
        expect(after).toEqual([]);
        expect(final).toEqual({ lines: 0, bytes: 0, end: cursor });
        expect(cursor).toBe(Buffer.byteLength(text));
        expect(visits).toEqual(expected);
        // Each line it could not read is named once, and the two reasons are
        // told apart, so a case that met both shapes shows both.
        expect(warnings).toHaveLength(unreadable);
        expect(warnings.filter((warning) => warning.includes("not JSON"))).toHaveLength(
          lines.filter((line) => line.kind === "not-json").length,
        );
        expect(warnings.filter((warning) => warning.includes("not an object"))).toHaveLength(
          lines.filter((line) => line.kind === "not-an-object").length,
        );
      } finally {
        console.warn = warn;
      }
    }
  });
});
