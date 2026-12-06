import { describe, expect, it } from "vitest";
import { accountLimits } from "./accountLimits";
import { accountKey } from "./placedAccounts";

/**
 * The captain's account Use on ask (docs/subscriptions-tab.md, "Use on"),
 * read wherever a move or a reopen asks whether an account may run a task's
 * project: one of this Mac's by its id, a computer's by its key.
 */

const CLAUDE = "anthropic-claude";

describe("whether an account's Use on allows a project, here or on a computer", () => {
  it("reads this Mac's account by its id and a computer's by its key, and one no longer listed allows nothing", () => {
    const home = [
      { id: "acct_work", providerId: CLAUDE, enabled: true, useOn: ["proj-acme"] },
      { id: "acct_personal", providerId: CLAUDE, enabled: true },
    ];
    const mini = [{ id: "acct_seat", providerId: CLAUDE, enabled: true, useOn: ["proj-acme"] }];
    const limits = accountLimits({
      home: () => home,
      there: (deviceId) => (deviceId === "mini" ? mini : undefined),
    });
    expect(limits.allows("acct_work", "proj-acme")).toBe(true);
    expect(limits.allows("acct_work", "proj-blog")).toBe(false);
    // Work tied to no project: only an account on All projects serves it.
    expect(limits.allows("acct_work", null)).toBe(false);
    expect(limits.allows("acct_personal", null)).toBe(true);
    expect(limits.allows(accountKey("mini", "acct_seat"), "proj-acme")).toBe(true);
    expect(limits.allows(accountKey("mini", "acct_seat"), "proj-blog")).toBe(false);
    expect(limits.allows(accountKey("mini", "acct_gone"), "proj-acme")).toBe(false);
  });
});
