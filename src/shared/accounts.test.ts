import { describe, expect, it } from "vitest";
import { asksOwnFolderSignIn } from "./accounts";

// docs/claude-client.md, "Accounts connected before the update": a Claude
// subscription still on the Terminal's login asks for one sign-in into a
// folder of its own, unless it is off or is access set up for Claude Code.
describe("asksOwnFolderSignIn", () => {
  it("asks only an enabled subscription on the Terminal's login with no access", () => {
    expect(asksOwnFolderSignIn({ enabled: true, claudeLogin: "terminal" })).toBe(true);
    expect(asksOwnFolderSignIn({ enabled: false, claudeLogin: "terminal" })).toBe(false);
    expect(asksOwnFolderSignIn({ enabled: true, claudeLogin: "own-folder" })).toBe(false);
    expect(asksOwnFolderSignIn({ enabled: true })).toBe(false);
    expect(
      asksOwnFolderSignIn({ enabled: true, claudeLogin: "terminal", access: "organization" }),
    ).toBe(false);
    expect(asksOwnFolderSignIn({ enabled: true, antigravityLogin: "terminal" })).toBe(true);
    expect(asksOwnFolderSignIn({ enabled: false, antigravityLogin: "terminal" })).toBe(false);
    expect(asksOwnFolderSignIn({ enabled: true, antigravityLogin: "own-folder" })).toBe(false);
  });
});
