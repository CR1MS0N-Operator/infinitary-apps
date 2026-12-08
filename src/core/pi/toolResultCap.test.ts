import { describe, expect, it } from "vitest";
import {
  capBashToolText,
  capReadToolText,
  MAX_TOOL_RESULT_BYTES,
  sliceUtf8Head,
  sliceUtf8Tail,
} from "./toolResultCap";

/** Deterministic xorshift32 PRNG for reproducible property tests. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hasLoneSurrogate(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      i++;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

const ALPHABET = [
  "a",
  "Z",
  "0",
  " ",
  "\n",
  "é", // 2-byte UTF-8
  "中", // 3-byte UTF-8
  "🚀", // 4-byte UTF-8 (surrogate pair)
  "🧪", // 4-byte UTF-8 (surrogate pair)
];

function randomUnicodeString(rng: () => number, maxChunks: number): string {
  const chunks = Math.floor(rng() * (maxChunks + 1));
  const out: string[] = [];
  for (let i = 0; i < chunks; i++) {
    const token = ALPHABET[Math.floor(rng() * ALPHABET.length)] as string;
    const repeat = 1 + Math.floor(rng() * 12);
    out.push(token.repeat(repeat));
  }
  return out.join("");
}

describe("single tool-result byte cap (SCR-533)", () => {
  it("pins the default cap at 48 KB (49,152 UTF-8 bytes)", () => {
    expect(MAX_TOOL_RESULT_BYTES).toBe(48 * 1024);
  });

  it("leaves read text at or below the cap unchanged", () => {
    const exact = "a".repeat(MAX_TOOL_RESULT_BYTES);
    const result = capReadToolText(exact);
    expect(result.truncated).toBe(false);
    expect(result.text).toBe(exact);
    expect(Buffer.byteLength(result.text, "utf8")).toBe(MAX_TOOL_RESULT_BYTES);
  });

  it("caps an oversized 270 KB multi-line read to <= 48 KB with exact offset continuation", () => {
    const line = `${"x".repeat(999)}`;
    const lines = Array.from(
      { length: 270 },
      (_, i) => `L${String(i + 1).padStart(3, "0")}:${line}`,
    );
    const input = lines.join("\n");
    expect(Buffer.byteLength(input, "utf8")).toBeGreaterThan(270_000);

    const capped = capReadToolText(input, { startLine: 1 });
    expect(capped.truncated).toBe(true);
    expect(Buffer.byteLength(capped.text, "utf8")).toBeLessThanOrEqual(MAX_TOOL_RESULT_BYTES);
    expect(capped.shownLines).toBeGreaterThan(0);
    expect(capped.nextOffset).toBe(1 + capped.shownLines);
    expect(capped.text).toContain(`Showing lines 1-${capped.shownLines}.`);
    expect(capped.text).toContain(`Use offset=${capped.nextOffset} to continue.`);
    // The last shown line is complete and the next line is not present.
    expect(capped.text).toContain(`L${String(capped.shownLines).padStart(3, "0")}:`);
    expect(capped.text).not.toContain(`L${String(capped.shownLines + 1).padStart(3, "0")}:`);
  });

  it("caps an oversized single-line read with multi-byte UTF-8 characters without splitting codepoints", () => {
    const singleLine = "🚀中éa".repeat(12_000); // > 100 KB on one line
    const capped = capReadToolText(singleLine, { startLine: 7 });
    expect(capped.truncated).toBe(true);
    expect(Buffer.byteLength(capped.text, "utf8")).toBeLessThanOrEqual(MAX_TOOL_RESULT_BYTES);
    expect(hasLoneSurrogate(capped.text)).toBe(false);
    // A single line has nothing after it: an offset would be past the end of the file.
    expect(capped.nextOffset).toBeUndefined();
    expect(capped.text).toContain("Line 7 truncated");
    expect(capped.text).toContain("It is the last line");

    const firstLineThenMore = `${singleLine}\nsecond line`;
    const withNext = capReadToolText(firstLineThenMore, { startLine: 7 });
    expect(withNext.nextOffset).toBe(8);
    expect(withNext.text).toContain("Use offset=8 for the next line");
  });

  it("caps oversized bash output while preserving exit header and tail diagnostics", () => {
    const prefix = "noise line\n".repeat(30_000); // ~330 KB
    const tailMarker = "FAIL src/example.test.ts: expected 1 to be 2";
    const capped = capBashToolText("exit 1\n", `${prefix}${tailMarker}`);
    expect(capped.truncated).toBe(true);
    expect(Buffer.byteLength(capped.text, "utf8")).toBeLessThanOrEqual(MAX_TOOL_RESULT_BYTES);
    expect(capped.text.startsWith("exit 1\n")).toBe(true);
    expect(capped.text).toContain("Output truncated to 49152 bytes");
    expect(capped.text).toContain("offset/limit");
    expect(capped.text.endsWith(tailMarker)).toBe(true);
  });

  it("never splits surrogate pairs or multi-byte UTF-8 sequences in head/tail slices", () => {
    const text = "a🚀中é".repeat(20);
    for (let limit = 0; limit <= 32; limit++) {
      const head = sliceUtf8Head(text, limit);
      const tail = sliceUtf8Tail(text, limit);
      expect(Buffer.byteLength(head, "utf8")).toBeLessThanOrEqual(limit);
      expect(Buffer.byteLength(tail, "utf8")).toBeLessThanOrEqual(limit);
      expect(hasLoneSurrogate(head)).toBe(false);
      expect(hasLoneSurrogate(tail)).toBe(false);
      expect(text.startsWith(head)).toBe(true);
      expect(text.endsWith(tail)).toBe(true);
    }
  });

  // Formal verification property tests (seeded deterministic generator).
  // Seed 20261206, 500 generated cases varying input length, line count,
  // multi-byte UTF-8 / surrogate pairs, startLine offset, and byte cap.
  it("property: capReadToolText never exceeds maxBytes, never splits UTF-8/UTF-16, and advances offset on truncation", () => {
    const rng = mulberry32(20261206);
    for (let i = 0; i < 500; i++) {
      const text = randomUnicodeString(rng, 250);
      const maxBytes = 256 + Math.floor(rng() * 4096);
      const startLine = 1 + Math.floor(rng() * 500);
      const result = capReadToolText(text, { startLine, maxBytes });

      expect(Buffer.byteLength(result.text, "utf8")).toBeLessThanOrEqual(maxBytes);
      expect(hasLoneSurrogate(result.text)).toBe(false);

      const inputBytes = Buffer.byteLength(text, "utf8");
      if (inputBytes <= maxBytes) {
        expect(result.truncated).toBe(false);
        expect(result.text).toBe(text);
      } else {
        expect(result.truncated).toBe(true);
        expect(result.nextOffset).toBeGreaterThanOrEqual(startLine + 1);
        expect(result.text).toContain(`offset=${result.nextOffset}`);
      }
    }
  });

  it("property: capBashToolText never exceeds maxBytes, never splits UTF-8/UTF-16, and preserves header on truncation", () => {
    const rng = mulberry32(20261207);
    for (let i = 0; i < 500; i++) {
      const exitCode = Math.floor(rng() * 256);
      const header = `exit ${exitCode}\n`;
      const body = randomUnicodeString(rng, 250);
      const maxBytes = 256 + Math.floor(rng() * 4096);
      const result = capBashToolText(header, body, { maxBytes });

      expect(Buffer.byteLength(result.text, "utf8")).toBeLessThanOrEqual(maxBytes);
      expect(hasLoneSurrogate(result.text)).toBe(false);

      const inputBytes = Buffer.byteLength(header + body, "utf8");
      if (inputBytes <= maxBytes) {
        expect(result.truncated).toBe(false);
        expect(result.text).toBe(header + body);
      } else {
        expect(result.truncated).toBe(true);
        expect(result.text.startsWith(header)).toBe(true);
      }
    }
  });
});
