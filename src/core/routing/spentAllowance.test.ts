import { describe, expect, it } from "vitest";
import type { RankedModel } from "./placedWork";
import { spentAllowanceOf } from "./spentAllowance";

// INF-8950 finding 2: a start a spent allowance stopped names which
// allowance is spent, when it resets and which signed-in models there have
// room, in place of advice to sign in.
const RESET_OPUS = Date.parse("2026-12-04T22:00:00Z");
const RESET_SONNET = Date.parse("2026-12-04T20:30:00Z");

const catalog: RankedModel[] = [
  {
    provider: "claude",
    id: "claude-opus-5-5",
    label: "Claude Opus 5.5",
    effectivePercentRemaining: 0,
    resetsAtMs: RESET_OPUS,
  },
  {
    provider: "claude",
    id: "claude-sonnet-5-5",
    label: "Claude Sonnet 5.5",
    effectivePercentRemaining: 0,
    resetsAtMs: RESET_SONNET,
  },
  // Claude's smaller model keeps an allowance of its own.
  {
    provider: "claude",
    id: "claude-haiku-5-5",
    label: "Claude Haiku 5.5",
    effectivePercentRemaining: 64,
  },
  { provider: "codex", id: "gpt-5.5", label: "GPT-5.5", effectivePercentRemaining: 41 },
  // Room, but not signed in on the computer the task runs on.
  { provider: "grok", id: "grok-4.6", label: "Grok 4.6", effectivePercentRemaining: 90 },
] as RankedModel[];

const available = [
  { provider: "anthropic-claude", id: "claude-opus-5-5" },
  { provider: "anthropic-claude", id: "claude-sonnet-5-5" },
  { provider: "anthropic-claude", id: "claude-haiku-5-5" },
  { provider: "openai-codex", id: "gpt-5.5" },
];

describe("spentAllowanceOf", () => {
  it("names the spent provider, its first reset and the signed-in models with room", () => {
    expect(spentAllowanceOf(["anthropic-claude"], catalog, available)).toEqual({
      providers: ["anthropic-claude"],
      resetsAt: RESET_SONNET,
      room: [
        { model: "anthropic-claude/claude-haiku-5-5", label: "Claude Haiku 5.5" },
        { model: "openai-codex/gpt-5.5", label: "GPT-5.5" },
      ],
      withRoom: ["anthropic-claude/claude-haiku-5-5", "openai-codex/gpt-5.5"],
    });
  });

  it("is undefined when no provider was skipped as spent, so another cause keeps its words", () => {
    expect(spentAllowanceOf(undefined, catalog, available)).toBeUndefined();
    expect(spentAllowanceOf([], catalog, available)).toBeUndefined();
  });

  it("names no room and no reset when nothing signed in there has room and no reading says when", () => {
    const spentEverywhere = catalog.map((row) => ({
      ...row,
      effectivePercentRemaining: 0,
      resetsAtMs: undefined,
    })) as RankedModel[];
    expect(
      spentAllowanceOf(["anthropic-claude", "openai-codex"], spentEverywhere, available),
    ).toEqual({
      providers: ["anthropic-claude", "openai-codex"],
      room: [],
      withRoom: [],
    });
  });
});
