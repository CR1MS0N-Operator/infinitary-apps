/**
 * What the account row a computer sends its home carries of a model hold
 * (docs/quota.md, "A hold on a model" and "A hold on a rate-limited model";
 * docs/helper.md, "Its own sign-ins"). The captain's words of the plan card
 * are why the row must carry the rate limit too: "when we are rate-limited
 * either switch the model to continue work or leave it paused and continue
 * with our other work". A task placed on a computer that runs work is served
 * by that computer's rows, so the rate-limit hold reaching those rows is what
 * keeps a lane there off a rate-limited model instead of retrying it.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { appPathsFor } from "../paths";
import { AccountVault } from "./accountVault";
import {
  holdRefusedTurns,
  rowHolds,
  SlowDownHoldBook,
  type SlowDownHoldRows,
} from "./slowDownHolds";

/** The vault's rows as the book reads them: one row, a clock the test moves. */
function book(start = 1_000_000) {
  const row: {
    slowDownHolds?: Record<string, { since: number; endsAt: number; refusals: number }>;
  } = {};
  const clock = { now: start };
  const rows: SlowDownHoldRows = {
    row: () => row,
    save: () => undefined,
    changed: () => undefined,
    now: () => clock.now,
  };
  return { book: new SlowDownHoldBook(rows), clock };
}

describe("a model hold on the account row", () => {
  it("carries the provider's wait as the row's reset, marked as a slow-down", () => {
    const held = book();
    held.book.hold("acct", "slowed-model", 30_000);
    // The row a computer sends its home: `resetsAt` is the wait's end, and
    // `slowDown` says it is the provider asking, never a plan's reset.
    expect(rowHolds(held.book, "acct")).toEqual([
      { model: "slowed-model", since: 1_000_000, resetsAt: 1_030_000, slowDown: true },
    ]);
  });

  it("carries nothing once the wait has ended", () => {
    const held = book();
    held.book.hold("acct", "slowed-model", 30_000);
    held.clock.now += 30_000;
    expect(rowHolds(held.book, "acct")).toEqual([]);
  });

  it("ends the hold when the account names another login", () => {
    const held = book();
    const logins: ((accountId: string) => void)[] = [];
    const refusals: ((accountId: string, model: string, wait?: number) => void)[] = [];
    holdRefusedTurns({
      slowDownHolds: held.book,
      onCustomLimitRefused: (listener) => {
        refusals.push(listener);
        return () => undefined;
      },
      onLoginChange: (listener) => {
        logins.push(listener);
        return () => undefined;
      },
    });
    refusals[0]?.("acct", "slowed-model", 30_000);
    expect(rowHolds(held.book, "acct")).toHaveLength(1);
    // The wait belonged to the sign-in the provider refused, so another
    // login ends it, as a credits hold ends on the same change.
    logins[0]?.("acct");
    expect(rowHolds(held.book, "acct")).toEqual([]);
  });
});

/**
 * The vault's own Try again, which is what the captain presses
 * (docs/quota.md, "A hold on a rate-limited model"): a rate limit on a
 * model is held by the vault's book, so only an answer reading its row
 * through the real vault can show the try ending it.
 */
describe("the vault's Try again on a rate-limited model", () => {
  /** A vault holding one custom connection, its row seeded before it opens. */
  function vaultWithRow() {
    const paths = appPathsFor(scratchDir("infinitary-slowdown-rows-"));
    mkdirSync(paths.accountsDir, { recursive: true, mode: 0o700 });
    writeFileSync(
      join(paths.accountsDir, "registry.json"),
      JSON.stringify({
        version: 1,
        accounts: [
          {
            id: "acct_custom",
            providerId: "claude",
            kind: "subscription_oauth",
            label: "The connection",
            enabled: true,
            createdAt: 1,
          },
        ],
        pins: {},
      }),
    );
    return AccountVault.create(paths, { now: () => 1_000_000 });
  }

  it("ends the hold the captain tries past", async () => {
    const vault = vaultWithRow();
    expect(vault.get("acct_custom")).toMatchObject({ id: "acct_custom" });
    vault.slowDownHolds.hold("acct_custom", "slowed-model", 30_000);
    expect(vault.slowDownHolds.held("acct_custom", "slowed-model")).toMatchObject({
      endsAt: 1_030_000,
    });
    // The captain presses Try again: the wait it was held on is over, so the
    // next turn is the attempt rather than one refused without being asked.
    vault.tryPastSpent("acct_custom");
    expect(vault.slowDownHolds.held("acct_custom", "slowed-model")).toBeUndefined();
  });
});
