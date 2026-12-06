import type { AccountView } from "@shared/accounts";
import { describe, expect, it } from "vitest";
import { orderedAccounts } from "./signInFlow";

// INF-8661's plan, disagreement 45: a computer that runs work lists its
// accounts in the order this computer does - its providers' order, then age.

const account = (id: string, providerId: string, createdAt: number): AccountView => ({
  id,
  providerId,
  kind: "subscription_oauth",
  label: id,
  enabled: true,
  connected: true,
  pinned: false,
  createdAt,
});

describe("one computer's accounts in the list's order", () => {
  it("goes by its providers' order, then the older account first, and a provider it does not list last", () => {
    const providers = [{ id: "anthropic-claude" }, { id: "openai-codex" }, { id: "xai" }];
    const listed = [
      account("grok", "xai", 5),
      account("codex-new", "openai-codex", 9),
      account("other", "kimi-coding", 1),
      account("claude", "anthropic-claude", 7),
      account("codex-old", "openai-codex", 2),
    ];
    expect(orderedAccounts(listed, providers).map((each) => each.id)).toEqual([
      "claude",
      "codex-old",
      "codex-new",
      "grok",
      "other",
    ]);
  });
});
