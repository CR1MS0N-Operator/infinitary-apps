import { describe, expect, it } from "vitest";
import { PlanWatch } from "./planWatch";

// INF-8664's approved plan, part 2: an allowance reading naming a different
// plan than the account's previous reading starts that account's read once.
describe("PlanWatch", () => {
  it("names a change once per plan an account moves to, never on its first reading", () => {
    const plans = new PlanWatch();
    const readings: [string, string | undefined][] = [
      ["acct_claude", "pro"],
      ["acct_codex", "plus"],
      ["acct_claude", "pro"],
      ["acct_claude", "max"],
      ["acct_claude", "max"],
      ["acct_codex", undefined],
      ["acct_codex", "pro"],
      ["acct_claude", "pro"],
    ];
    expect(readings.map(([accountId, plan]) => plans.changed(accountId, plan))).toEqual([
      false,
      false,
      false,
      true,
      false,
      false,
      true,
      true,
    ]);
  });
});
