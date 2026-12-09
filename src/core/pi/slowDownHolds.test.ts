/**
 * A provider's slow-down holds one model of an account (docs/quota.md, "A
 * hold on a rate-limited model"): the captain's words of the plan card -
 * "when we are rate-limited either switch the model to continue work or
 * leave it paused and continue with our other work" - are what this file
 * tests, on the real hold book over the vault's rows.
 *
 * The rule it pins is the wait itself: a refusal holds for its Retry-After,
 * clamped between 10 seconds and 10 minutes, doubled for each further
 * refusal while the hold still stands, and never past that ceiling.
 */
import { describe, expect, it } from "vitest";
import {
  SLOW_DOWN_MAX_MS,
  SLOW_DOWN_MIN_MS,
  SlowDownHoldBook,
  type SlowDownHoldRows,
  slowDownWaitMs,
} from "./slowDownHolds";

/** The vault's rows as the book reads them: one row, a clock the test moves. */
function book(start = 1_000_000) {
  const row: {
    slowDownHolds?: Record<string, { since: number; endsAt: number; refusals: number }>;
  } = {};
  const clock = { now: start };
  const changes: string[] = [];
  const rows: SlowDownHoldRows = {
    row: () => row,
    save: () => undefined,
    changed: (accountId) => changes.push(accountId),
    now: () => clock.now,
  };
  return { book: new SlowDownHoldBook(rows), clock, changes, row: () => row };
}

describe("a provider's slow-down on one model", () => {
  it("holds for the Retry-After the provider asked, from the refusal", () => {
    const held = book();
    held.book.hold("acct", "model", 30_000);
    expect(held.book.held("acct", "model")).toEqual({
      since: 1_000_000,
      endsAt: 1_030_000,
      refusals: 1,
    });
    // The account's other models are untouched: the fleet keeps working.
    expect(held.book.held("acct", "another")).toBeUndefined();
    expect(held.changes).toEqual(["acct"]);
  });

  it("clamps the provider's wait between 10 seconds and 10 minutes", () => {
    // The rule, every case: no Retry-After, one below the floor, one above
    // the ceiling, and one that is not a number at all.
    const cases: { asked: number | undefined; wait: number; why: string }[] = [
      { asked: undefined, wait: SLOW_DOWN_MIN_MS, why: "the provider named no wait" },
      { asked: 1_000, wait: SLOW_DOWN_MIN_MS, why: "it asked for a second" },
      { asked: 30_000, wait: 30_000, why: "it asked for half a minute" },
      { asked: SLOW_DOWN_MIN_MS, wait: SLOW_DOWN_MIN_MS, why: "it asked for the floor itself" },
      { asked: SLOW_DOWN_MAX_MS, wait: SLOW_DOWN_MAX_MS, why: "it asked for the ceiling itself" },
      { asked: 3_600_000, wait: SLOW_DOWN_MAX_MS, why: "it asked for an hour" },
      { asked: Number.NaN, wait: SLOW_DOWN_MIN_MS, why: "its wait could not be read" },
      { asked: Number.POSITIVE_INFINITY, wait: SLOW_DOWN_MIN_MS, why: "its wait was no number" },
    ];
    for (const { asked, wait, why } of cases) {
      expect(slowDownWaitMs(asked, 1), why).toBe(wait);
    }
  });

  it("doubles for each further refusal and never past 10 minutes", () => {
    const waits = [1, 2, 3, 4, 5, 6, 7].map((refusals) => slowDownWaitMs(30_000, refusals));
    expect(waits).toEqual([30_000, 60_000, 120_000, 240_000, 480_000, 600_000, 600_000]);
  });

  it("never waits outside the clamp, for every ask and every refusal count", () => {
    // The rule in every case the hold can be built from: whatever the provider
    // asks and however many refusals the hold already covers, the wait stays
    // between the floor and the ceiling. Refusals run past the doubling cap
    // (16) so a saturated count cannot overflow the arithmetic either.
    const asks = [
      undefined,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -5_000,
      0,
      1,
      5_000,
      10_000,
      30_000,
      60_000,
      300_000,
      600_000,
      600_001,
      3_600_000,
      Number.MAX_SAFE_INTEGER,
    ];
    for (const asked of asks) {
      for (let refusals = 1; refusals <= 64; refusals += 1) {
        const wait = slowDownWaitMs(asked, refusals);
        expect(Number.isFinite(wait), `asked ${String(asked)} at ${refusals}`).toBe(true);
        expect(wait, `asked ${String(asked)} at ${refusals}`).toBeGreaterThanOrEqual(
          SLOW_DOWN_MIN_MS,
        );
        expect(wait, `asked ${String(asked)} at ${refusals}`).toBeLessThanOrEqual(SLOW_DOWN_MAX_MS);
      }
    }
  });

  it("counts a second refusal while the hold stands against the same hold", () => {
    const held = book();
    held.book.hold("acct", "model", 30_000);
    held.clock.now += 5_000;
    held.book.hold("acct", "model", 30_000);
    // 60 s from the second refusal, at 1_005_000, outlasts the first's end.
    expect(held.book.held("acct", "model")).toEqual({
      since: 1_000_000,
      endsAt: 1_065_000,
      refusals: 2,
    });
    // The second refusal moved the wait's end, which the row's own readers
    // name (docs/helper.md, "Its own sign-ins"), so it is announced again;
    // the ladder's wake dedupes on `since`, which did not move.
    expect(held.changes).toEqual(["acct", "acct"]);
  });

  it("starts a fresh hold when the last one had ended", () => {
    const held = book();
    held.book.hold("acct", "model", 30_000);
    held.clock.now += 40_000;
    expect(held.book.held("acct", "model")).toBeUndefined();
    held.book.hold("acct", "model", 30_000);
    expect(held.book.held("acct", "model")).toEqual({
      since: 1_040_000,
      endsAt: 1_070_000,
      refusals: 1,
    });
    expect(held.changes).toEqual(["acct", "acct"]);
  });

  it("ends when a turn on that model answers", () => {
    const held = book();
    held.book.hold("acct", "model", 10 * 60_000);
    expect(held.book.served("acct", "model")).toBe(true);
    expect(held.book.held("acct", "model")).toBeUndefined();
    // Nothing more answers on it: no second change is announced.
    expect(held.book.served("acct", "model")).toBe(false);
    // The hold began and ended, so the lanes hear it twice: they go out at the
    // answer, not at the wait's end.
    expect(held.changes).toEqual(["acct", "acct"]);
  });

  it("reports every standing hold, and forgets one whose wait passed", () => {
    const held = book();
    held.book.hold("acct", "one", 20_000);
    held.clock.now += 25_000;
    held.book.hold("acct", "two", 40_000);
    expect(held.book.standing("acct")).toEqual([
      { model: "two", since: 1_025_000, endsAt: 1_065_000 },
    ]);
    // Reading a hold drops the lapsed one from the row, so the row saves once.
    expect(held.row().slowDownHolds).toEqual({
      two: { since: 1_025_000, endsAt: 1_065_000, refusals: 1 },
    });
  });

  it("ends every hold of an account on the captain's Try again", () => {
    const held = book();
    held.book.hold("acct", "one", 20_000);
    held.book.hold("acct", "two", 40_000);
    held.book.end("acct");
    expect(held.book.standing("acct")).toEqual([]);
  });
});
