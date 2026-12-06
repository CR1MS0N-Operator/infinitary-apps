import type { AccountView } from "@shared/accounts";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import { type ComputerSignIns, signInPlace } from "@shared/signIns";
import { describe, expect, it } from "vitest";
import { computerSelectors } from "../../../tests/helpers/accountSelectors";
import { PlacedAccounts } from "./placedAccounts";

/**
 * The captain's ask, on a computer that runs work: a task starting there
 * binds only an account whose Use on allows its project
 * (docs/subscriptions-tab.md, "Use on"), whatever has more room.
 */

const NOW = Date.parse("2026-12-03T12:00:00Z");
const OPUS = { provider: CLAUDE_PROVIDER_ID, id: "claude-opus-5-5" };

function claude(id: string, useOn?: string[]): AccountView {
  return {
    id,
    providerId: CLAUDE_PROVIDER_ID,
    kind: "subscription_oauth",
    label: `${id}@example.com`,
    enabled: true,
    connected: true,
    pinned: false,
    createdAt: 1,
    claudeLogin: "own-folder",
    ...(useOn ? { useOn } : {}),
  };
}

function reading(accountId: string, percentRemaining: number) {
  return {
    provider: "claude",
    label: "Claude",
    accountId,
    status: "ok" as const,
    stale: false,
    windows: [
      {
        id: "five_hour",
        label: "5h",
        percentRemaining,
        resetsAtMs: NOW + 3_600_000,
        windowSeconds: 5 * 3600,
      },
    ],
  };
}

// The account limited to one project has less room there than the other.
const MINI: ComputerSignIns = {
  providers: [],
  accounts: [claude("seat", ["acme"]), claude("max", ["site"])],
  quota: {
    generatedAt: new Date(NOW).toISOString(),
    fetchedAt: NOW,
    providers: [reading("seat", 20), reading("max", 90)],
  },
  served: [
    { accountId: "seat", models: [OPUS] },
    { accountId: "max", models: [OPUS] },
  ],
};

const PROJECTS: Record<string, string> = { "task-acme": "acme", "task-site": "site" };

const accounts = new PlacedAccounts({
  signIns: async () => MINI,
  catalogModels: () => [{ ...OPUS, name: "Claude Opus 5.5" }],
  placeOf: () => signInPlace({ name: "Mac mini", onThisMac: false }),
  selectors: () =>
    computerSelectors(() => MINI, {
      now: () => NOW,
      projectOf: (taskId) => PROJECTS[taskId] ?? null,
    }),
  now: () => NOW,
});

describe("a task starting on a computer binds only an account its project may use", () => {
  it("binds the limited account there for its own project, whatever has more room", async () => {
    const pool = await accounts.served("mac-mini", false, "task-acme");
    expect(pool.modelAccounts?.get("anthropic-claude/claude-opus-5-5")).toBe("seat");
    const site = await accounts.served("mac-mini", false, "task-site");
    expect(site.modelAccounts?.get("anthropic-claude/claude-opus-5-5")).toBe("max");
  });

  it("offers a task of another project, or work tied to none, no Claude model there", async () => {
    const other = await accounts.served("mac-mini", false, "task-other");
    expect(other.available).toEqual([]);
    const none = await accounts.served("mac-mini");
    expect(none.available).toEqual([]);
    // What Use on alone keeps from it there, for its wait's words (`RouteResult.useOnOnly`).
    expect(other.leftOut).toEqual([OPUS]);
    expect(none.leftOut).toEqual([OPUS]);
    expect((await accounts.served("mac-mini", false, "task-acme")).leftOut).toBeUndefined();
  });
});
