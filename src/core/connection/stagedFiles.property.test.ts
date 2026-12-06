import { MESSAGE_FILES_MAX_BYTES, MESSAGE_PICTURES_MAX_BYTES } from "@shared/pictureSets";
import { describe, expect, it } from "vitest";
import {
  packInvokeFrames,
  readStaged,
  STAGED_MAX,
  STAGED_MAX_BYTES,
  StagedTexts,
} from "./stagedText";

/** Exact-length base64 string for `bytes` binary bytes without random allocation overhead. */
function syntheticBase64(bytes: number): string {
  const groups = Math.floor(bytes / 3);
  const rem = bytes % 3;
  const body = "AAAA".repeat(groups);
  if (rem === 1) return `${body}AA==`;
  if (rem === 2) return `${body}AAA=`;
  return body;
}

describe("formal verification: staged message attached files (INF-8893 part 2)", () => {
  // Rule 2 (bounded): through the real `packInvokeFrames` that `HomeLink.send` calls, for every
  // staged-string count from 0 to 66 (770 KB pieces, >1 MiB base64 each, within both 25 MB budgets)
  // and every unstaged piece count from 0 to 70 (720 KB pieces, 983,040 base64 chars each < 1 MiB,
  // crossing the 64 MiB frame limit at k = 69), plus the full combined budgets, a message either
  // arrives whole with exact arguments on the home or is refused before any frame leaves.
  it("rule 2 (bounded): every count up to 66 staged strings and 70 unstaged pieces arrives whole or is refused pre-send", () => {
    const stagedPiece = syntheticBase64(770 * 1024); // ~1.027 MiB base64 (>= STAGED_TEXT_MIN_BYTES)
    const unstagedPiece = syntheticBase64(720 * 1024); // 983,040 base64 chars (< STAGED_TEXT_MIN_BYTES)

    // Bound 1: every staged-string count n in 0..66 (split evenly across attachedFiles and pictures,
    // staying within both 25 MB budgets). Independent expectation: home holds at most STAGED_MAX (64).
    for (let n = 0; n <= 66; n++) {
      const fileCount = Math.ceil(n / 2);
      const picCount = Math.floor(n / 2);
      expect(fileCount * 770 * 1024).toBeLessThanOrEqual(MESSAGE_FILES_MAX_BYTES);
      expect(picCount * 770 * 1024).toBeLessThanOrEqual(MESSAGE_PICTURES_MAX_BYTES);

      const args = [
        {
          text: `staged-count-${n}`,
          attachedFiles: Array.from({ length: fileCount }, (_, i) => ({
            name: `f-${i}.pdf`,
            data: stagedPiece,
          })),
          images: Array.from({ length: picCount }, () => ({
            mimeType: "image/png" as const,
            data: stagedPiece,
          })),
        },
      ];

      const id = 100 + n;
      const packed = packInvokeFrames(id, "inf:converse", args, true);
      expect(packed !== null, `staged count ${n}`).toBe(n <= STAGED_MAX);

      if (packed) {
        const store = new StagedTexts();
        let totalStagedBytes = 0;
        for (const frame of packed.staged) {
          totalStagedBytes += Buffer.byteLength(frame.text, "utf8");
          store.hold(frame);
        }
        expect(totalStagedBytes).toBeLessThanOrEqual(STAGED_MAX_BYTES);
        const restored = readStaged(
          { args: packed.compact, ...(packed.wasStaged ? { staged: true as const } : {}) },
          "inf:converse",
          store.take(id),
        );
        expect(restored).toEqual(args);
      }
    }

    // Bound 2: every unstaged piece count k in 0..70 (720 KB pieces -> 983,040 base64 chars each,
    // 0 staged strings). Independent crossing point from arithmetic:
    // 68 * 983,040 = 66,846,720 bytes (< 64 MiB = 67,108,864), while 69 * 983,040 = 67,829,760 (> 64 MiB).
    for (let k = 0; k <= 70; k++) {
      const fileCount = Math.ceil(k / 2);
      const picCount = Math.floor(k / 2);
      expect(fileCount * 720 * 1024).toBeLessThanOrEqual(MESSAGE_FILES_MAX_BYTES);
      expect(picCount * 720 * 1024).toBeLessThanOrEqual(MESSAGE_PICTURES_MAX_BYTES);

      const args = [
        {
          text: `unstaged-count-${k}`,
          attachedFiles: Array.from({ length: fileCount }, (_, i) => ({
            name: `u-${i}.pdf`,
            data: unstagedPiece,
          })),
          images: Array.from({ length: picCount }, () => ({
            mimeType: "image/png" as const,
            data: unstagedPiece,
          })),
        },
      ];

      const id = 200 + k;
      const packed = packInvokeFrames(id, "inf:converse", args, true);
      expect(packed !== null, `unstaged count ${k}`).toBe(k <= 68);
      if (packed) {
        expect(packed.staged).toHaveLength(0);
        expect(packed.compact).toEqual(args);
      }
    }

    // Exact 25 MB single file and full combined budgets (25 MB file + five 5 MB pictures + four 5 MB text files).
    const fullArgs = [
      {
        text: "full-budgets-combined",
        attachedFiles: [{ name: "report.pdf", data: syntheticBase64(MESSAGE_FILES_MAX_BYTES) }],
        images: Array.from({ length: 5 }, () => ({
          mimeType: "image/png" as const,
          data: syntheticBase64(5 * 1024 * 1024),
        })),
        files: Array.from({ length: 4 }, (_, i) => ({
          name: `note-${i}.txt`,
          text: "x".repeat(5 * 1024 * 1024),
        })),
      },
    ];
    const full = packInvokeFrames(300, "inf:converse", fullArgs, true);
    expect(full).not.toBeNull();
    if (full) {
      const fullStore = new StagedTexts();
      for (const frame of full.staged) fullStore.hold(frame);
      expect(
        readStaged({ args: full.compact, staged: true }, "inf:converse", fullStore.take(300)),
      ).toEqual(fullArgs);
    }
  });
});
