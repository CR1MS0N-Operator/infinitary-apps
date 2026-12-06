/**
 * What a crewmate is told of a fold (`crewFolds.ts`), at the one rule no
 * turn test reaches cheaply: a conversation on a computer that cannot tell
 * the home it folded hears, on every turn after its first, that it may have
 * folded. INF-8378 pick 3: after a summary, a crewmate goes back to its
 * task record, "cover ... a computer that does not report its folds".
 */

import { describe, expect, it } from "vitest";
import { foldTold, heardFold } from "./crewFolds";

describe("a fold on a computer that cannot report its folds", () => {
  it("names a fold as possible on every turn after the conversation's first, and never on its first", () => {
    const quiet = { fold: undefined, conversation: "s1", foldsHeard: false };
    expect(foldTold({ ...quiet, turnedIn: undefined })).toBeUndefined();
    expect(foldTold({ ...quiet, turnedIn: "s1" })).toBe("maybe");
    // A renewed conversation's first turn starts from its brief, not a summary.
    expect(foldTold({ ...quiet, conversation: "s2", turnedIn: "s1" })).toBeUndefined();
  });

  it("keeps a fold its home heard of a renewed conversation from reaching the new one", () => {
    const fold = heardFold(undefined, { type: "context_compacted", turn: "unknown" }, "s1");
    expect(foldTold({ fold, conversation: "s1", foldsHeard: true, turnedIn: "s1" })).toBe("folded");
    expect(
      foldTold({ fold, conversation: "s2", foldsHeard: true, turnedIn: "s1" }),
    ).toBeUndefined();
  });
});
