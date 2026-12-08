import { describe, expect, it } from "vitest";
import { HOLD_SPILLS_AFTER_MS, ModelHoldBook } from "./modelHolds";

/** A book over one account row, with a fixed clock. */
function book(
  holds: Record<string, { since: number; resetsAt: number }>,
  now: number,
): ModelHoldBook {
  const rows: Record<string, { modelHolds?: typeof holds }> = { acct: { modelHolds: holds } };
  return new ModelHoldBook({
    row: (accountId) => rows[accountId],
    save: () => {},
    changed: () => {},
    now: () => now,
  });
}

describe("heldPast", () => {
  it("names only the models whose hold has stood past the threshold, even near its reset", () => {
    const now = 1_000_000;
    const holds = book(
      {
        young: { since: now - 5 * 60 * 1000, resetsAt: now + 60 * 60 * 1000 },
        exact: { since: now - HOLD_SPILLS_AFTER_MS, resetsAt: now + 60 * 60 * 1000 },
        old: { since: now - HOLD_SPILLS_AFTER_MS - 1, resetsAt: now + 2 * 60 * 1000 },
      },
      now,
    );
    // `old` keeps spilling though its reset is two minutes away: the hold's age is read, not what is left of it.
    expect(holds.heldPast("acct", HOLD_SPILLS_AFTER_MS)).toEqual(["old"]);
  });

  it("names nothing for an account with no holds", () => {
    expect(book({}, 1_000_000).heldPast("acct", HOLD_SPILLS_AFTER_MS)).toEqual([]);
    expect(book({}, 1_000_000).heldPast("another", HOLD_SPILLS_AFTER_MS)).toEqual([]);
  });
});
