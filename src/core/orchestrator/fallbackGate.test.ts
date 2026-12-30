/**
 * The automatic 410/429 fallback gate (SCR-1596): a held model moves on its own
 * only to a target no more expensive on any listed rate, no lower slot, with
 * both known; a costlier, lower-slot, unknown or cross-provider target waits on
 * the captain's move-ask card. Every allowed move is announced in the feed and
 * the task record; the same model on another account raises no press.
 */
import { describe, expect, it } from "vitest";
import { setup } from "../../../tests/helpers/cardServiceHarness";
import {
  chooseFallback,
  type FallbackCandidate,
  fallbackAllowed,
  fallbackAnnouncement,
  fallbackAskQuestion,
} from "./fallbackGate";
import { FIRSTMATE_FALLBACK_ASK_CARD_ID, HOST_CARD_PRIORITY } from "./hostCards";

const deepseek: FallbackCandidate = {
  provider: "custom",
  id: "deepseek-v4-flash",
  rates: { input: 0.05, output: 0.48, cacheRead: 0.01, cacheWrite: 0.05 },
  slots: ["medium"],
};
const qwenFree: FallbackCandidate = {
  provider: "custom",
  id: "qwen4-35b",
  rates: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  slots: ["medium"],
};
const glm: FallbackCandidate = {
  provider: "custom",
  id: "glm-5.3-flash",
  rates: { input: 0.15, output: 0.5, cacheRead: 0.03, cacheWrite: 0.15 },
  slots: ["high"],
};
const lfmLow: FallbackCandidate = {
  provider: "custom",
  id: "lfm3-1.7b",
  rates: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  slots: ["low"],
};

describe("automatic fallback gate", () => {
  it("moves to a no-more-expensive, no-lower-slot target with known price and slot, and announces it", () => {
    // Intent: SCR-1596, an allowed fallback moves itself and is announced.
    expect(fallbackAllowed(deepseek, qwenFree)).toEqual({ allowed: true });
    const cheapHigh: FallbackCandidate = {
      ...glm,
      rates: { ...deepseek.rates },
      slots: ["high"],
    };
    expect(fallbackAllowed(deepseek, cheapHigh)).toEqual({ allowed: true });
    const choice = chooseFallback(deepseek, [qwenFree, cheapHigh]);
    expect(choice).toEqual({ kind: "move", to: qwenFree });
    const announced = fallbackAnnouncement(deepseek, qwenFree, "rate_limit");
    expect(announced.feedLine).toContain("deepseek-v4-flash");
    expect(announced.feedLine).toContain("qwen4-35b");
    expect(announced.feedLine).toContain("rate-limited");
    expect(announced.recordLine).toBe(
      "fallback custom/deepseek-v4-flash -> custom/qwen4-35b: rate_limit",
    );
    const deprecated = fallbackAnnouncement(deepseek, glm, "deprecated");
    expect(deprecated.feedLine).toContain("no longer offered");
    expect(deprecated.recordLine).toContain("deprecated");
  });

  it("asks the captain when the target costs more on any listed rate", () => {
    // Intent: SCR-1596, a costlier fallback stays held and raises a move-ask.
    expect(fallbackAllowed(deepseek, glm)).toEqual({ allowed: false, reason: "costlier" });
    const costlier: FallbackCandidate = {
      ...glm,
      rates: { input: 0.2, output: 0.48, cacheRead: 0, cacheWrite: 0 },
      slots: ["medium"],
    };
    expect(fallbackAllowed(deepseek, costlier)).toEqual({
      allowed: false,
      reason: "costlier",
    });
    expect(chooseFallback(deepseek, [costlier])).toEqual({
      kind: "ask",
      to: costlier,
      reason: "costlier",
    });
    expect(fallbackAskQuestion(deepseek, costlier, "costlier")).toContain("costs more");
  });

  it("asks the captain when the target sits at a lower slot", () => {
    // Intent: SCR-1596, a lower-slot fallback stays held and raises a move-ask.
    expect(fallbackAllowed(deepseek, lfmLow)).toEqual({
      allowed: false,
      reason: "lower-slot",
    });
    expect(chooseFallback(deepseek, [lfmLow])).toEqual({
      kind: "ask",
      to: lfmLow,
      reason: "lower-slot",
    });
    expect(fallbackAskQuestion(deepseek, lfmLow, "lower-slot")).toContain("lower slot");
  });

  it("asks the captain when price or slot is unknown, and for a cross-provider target", () => {
    // Intent: SCR-1596, unknown price/slot or another provider never moves by itself.
    const unpriced: FallbackCandidate = { ...qwenFree, rates: undefined };
    expect(fallbackAllowed(deepseek, unpriced)).toEqual({
      allowed: false,
      reason: "unknown-price",
    });
    const partial: FallbackCandidate = {
      ...qwenFree,
      rates: { input: 0, output: Number.NaN },
    };
    expect(fallbackAllowed(deepseek, partial)).toEqual({
      allowed: false,
      reason: "unknown-price",
    });
    const unslotted: FallbackCandidate = { ...qwenFree, slots: undefined };
    expect(fallbackAllowed(deepseek, unslotted)).toEqual({
      allowed: false,
      reason: "unknown-slot",
    });
    const otherProvider: FallbackCandidate = {
      ...qwenFree,
      provider: "elsewhere",
    };
    expect(fallbackAllowed(deepseek, otherProvider)).toEqual({
      allowed: false,
      reason: "cross-provider",
    });
    expect(chooseFallback(deepseek, [otherProvider])).toEqual({
      kind: "ask",
      to: otherProvider,
      reason: "cross-provider",
    });
  });

  it("shows the move-ask card for a gated fallback and keeps it as a decision", () => {
    // Intent: SCR-1596, the gated fallback raises a move-ask card for the captain.
    const { make, cardStore } = setup();
    const cards = make();
    const question = fallbackAskQuestion(deepseek, lfmLow, "lower-slot");
    cards.hostCards.addFirstmateFallbackAskCard({ question, to: lfmLow });
    const card = cards.get(FIRSTMATE_FALLBACK_ASK_CARD_ID);
    expect(card?.author).toBe("host");
    expect(card?.priority).toBe(HOST_CARD_PRIORITY);
    expect(card?.body).toContain(question);
    expect(card?.actions.map((action) => action.id)).toEqual(["move-flagship", "open-settings"]);
    expect(card?.actions[0]).toMatchObject({
      default: true,
      effect: { kind: "host", op: "move-flagship", arg: "custom/lfm3-1.7b" },
    });
    // A second ask for the same fallback revises the one card, no duplicate offer.
    cards.hostCards.addFirstmateFallbackAskCard({ question, to: lfmLow });
    expect(
      cardStore
        .observations(FIRSTMATE_FALLBACK_ASK_CARD_ID)
        .filter((observation) => observation.kind === "offer"),
    ).toHaveLength(1);
    cards.hostCards.withdrawFallbackAskCard("moved");
    expect(cards.has(FIRSTMATE_FALLBACK_ASK_CARD_ID)).toBe(false);
    cards.dispose();
  });

  it("moves the same model on another account with no press", () => {
    // Intent: SCR-1596, the same model on another account is not a model change.
    const otherAccount: FallbackCandidate = { provider: deepseek.provider, id: deepseek.id };
    expect(fallbackAllowed(deepseek, otherAccount)).toEqual({ allowed: true });
    expect(chooseFallback(deepseek, [otherAccount])).toEqual({
      kind: "move",
      to: otherAccount,
    });
  });
});
