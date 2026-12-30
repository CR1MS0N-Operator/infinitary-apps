/**
 * The automatic 410/429 fallback gate (SCR-1596): a held model moves on its own
 * only to a target no more expensive on any listed rate, no lower slot, with
 * both known; a costlier, lower-slot, unknown or cross-provider target waits on
 * the captain's move-ask card. Every allowed move is announced in the feed and
 * the task record; the same model on another account raises no press.
 */
import { describe, expect, it, vi } from "vitest";
import { setup } from "../../../tests/helpers/cardServiceHarness";
import { CrewFallback } from "./crewFallback";
import {
  breakerFailureReason,
  chooseFallback,
  type FallbackCandidate,
  fallbackAllowed,
  fallbackAnnouncement,
  fallbackAskBody,
  fallbackAskQuestion,
} from "./fallbackGate";
import { FirstmateBreaker } from "./firstmateBreaker";
import { fallbackCandidates } from "./firstmateModelPick";
import {
  crewFallbackAskCardId,
  FIRSTMATE_FALLBACK_ASK_CARD_ID,
  HOST_CARD_PRIORITY,
} from "./hostCards";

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
    const holdUntil = 1_800_000_300_000;
    const announced = fallbackAnnouncement(deepseek, qwenFree, "rate_limit", { holdUntil });
    expect(announced.feedLine).toContain("deepseek-v4-flash");
    expect(announced.feedLine).toContain("qwen4-35b");
    expect(announced.feedLine).toContain("rate-limited");
    expect(announced.feedLine).toContain("rates 0.05/0.48/0.01/0.05");
    expect(announced.feedLine).toContain("slot medium");
    expect(announced.feedLine).toContain("Held until");
    // The record names the hold end and both models' rates and slots too.
    expect(announced.recordLine).toContain(
      "fallback custom/deepseek-v4-flash -> custom/qwen4-35b: rate_limit",
    );
    expect(announced.recordLine).toContain("from rates 0.05/0.48/0.01/0.05 USD/M slot medium");
    expect(announced.recordLine).toContain("to rates 0/0/0/0 USD/M slot medium");
    expect(announced.recordLine).toContain(`held until ${new Date(holdUntil).toISOString()}`);
    const deprecated = fallbackAnnouncement(deepseek, glm, "deprecated");
    expect(deprecated.feedLine).toContain("no longer offered");
    expect(deprecated.recordLine).toContain("deprecated");
    expect(deprecated.recordLine).toContain("held until ready");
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
    const body = fallbackAskBody({
      question,
      from: deepseek,
      to: lfmLow,
      heldUntil: 1_800_000_300_000,
      others: [glm],
    });
    cards.hostCards.addFirstmateFallbackAskCard({ question, body, to: lfmLow });
    const card = cards.get(FIRSTMATE_FALLBACK_ASK_CARD_ID);
    expect(card?.author).toBe("host");
    expect(card?.priority).toBe(HOST_CARD_PRIORITY);
    expect(card?.body).toContain(question);
    expect(card?.body).toContain("rates 0.05/0.48/0.01/0.05");
    expect(card?.body).toContain("slot medium");
    expect(card?.body).toContain("slot low");
    expect(card?.body).toContain("Held until");
    expect(card?.body).toContain("glm-5.3-flash");
    expect(card?.actions.map((action) => action.id)).toEqual([
      "move-flagship",
      "decline-fallback-ask",
      "open-settings",
    ]);
    expect(card?.actions[0]).toMatchObject({
      default: true,
      effect: { kind: "host", op: "move-flagship", arg: "custom/lfm3-1.7b" },
    });
    expect(card?.actions[1]).toMatchObject({ id: "decline-fallback-ask", declines: true });
    // A second ask for the same fallback revises the one card, no duplicate offer.
    cards.hostCards.addFirstmateFallbackAskCard({ question, body, to: lfmLow });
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

  it("classifies only a 410 status or a model-deprecation shape as deprecated (R6)", () => {
    // Intent: SCR-1596, a 400 mentioning a deprecated parameter never quarantines a model.
    expect(breakerFailureReason("410 ModelDeprecated", 410)).toBe("deprecated");
    expect(breakerFailureReason("Model gpt-old is deprecated", undefined)).toBe("deprecated");
    expect(breakerFailureReason("this is a deprecated model", undefined)).toBe("deprecated");
    expect(breakerFailureReason("400 Bad Request: deprecated parameter", 400)).toBeUndefined();
    expect(breakerFailureReason("a deprecated option", undefined)).toBeUndefined();
    expect(breakerFailureReason("429 Too Many Requests", 429)).toBe("rate_limit");
    expect(breakerFailureReason("rate limit exceeded", undefined)).toBe("rate_limit");
    expect(breakerFailureReason("model overloaded", 503)).toBeUndefined();
  });

  it("keeps the same-model fallback candidate first (R8)", () => {
    // Intent: SCR-1596, another account serving the same model is an allowed fallback.
    const options = {
      availableModels: () => [deepseek, qwenFree],
      quotaModels: () => undefined,
      slotsOf: () => ["medium"],
      readsPictures: () => true,
    } as unknown as Parameters<typeof fallbackCandidates>[0];
    const ordered = fallbackCandidates(options, deepseek, () => false);
    expect(ordered[0]).toMatchObject({ provider: deepseek.provider, id: deepseek.id });
  });

  it("assembles the production first-mate fallback pool from servable models and announces it (R1, R5)", () => {
    // Intent: SCR-1596 review R1: a healthy candidate is kept and a held current model dropped,
    // then moved with rates, slot and hold in the feed and record.
    const { make } = setup();
    const cards = make();
    const events: { type: string; text?: string }[] = [];
    const moves: { target: string; automatic?: unknown }[] = [];
    const seat = {
      boundAccountId: "acct_a",
      modelRef: () => ({ provider: deepseek.provider, id: deepseek.id }),
      refusals: { raiseStuckCard: vi.fn() },
      raiseSessionFailureCard: vi.fn(),
      moveFlagship: vi.fn(async (target: string, automatic?: unknown) => {
        moves.push({ target, automatic });
      }),
    };
    const heldUntil = Date.now() + 300_000;
    const options = {
      availableModels: () => [deepseek, qwenFree],
      quotaModels: () => undefined,
      slotsOf: () => ["medium"],
      readsPictures: () => true,
      settings: {
        getFirstmateModel: () => ({ provider: deepseek.provider, id: deepseek.id }),
        getFirstmateMovedFrom: () => null,
        setFirstmateMovedFrom: vi.fn(),
      },
      flagship: {
        servesFirstmate: () => true,
        modelCost: (model: { id: string }) =>
          model.id === deepseek.id
            ? deepseek.rates
            : model.id === qwenFree.id
              ? qwenFree.rates
              : undefined,
        modelServableAnywhere: (provider: string, id: string) =>
          !(provider === deepseek.provider && id === deepseek.id),
        deriveForProvider: (_provider: string, id: string) =>
          id === qwenFree.id ? "acct_b" : undefined,
        pause: () => undefined,
      },
      supervisor: { cards },
      broadcastEvent: (event: { type: string; text?: string }) => events.push(event),
    } as unknown as ConstructorParameters<typeof FirstmateBreaker>[0];
    const breaker = new FirstmateBreaker(options, seat as never);
    expect(breaker.fallbackAfterHold("rate_limit", heldUntil)).toBe("moved");
    expect(moves[0]?.target).toBe("custom/qwen4-35b");
    const automatic = (moves[0]?.automatic ?? {}) as { reason?: string; recordLine?: string };
    expect(automatic.reason).toBe("rate_limit");
    expect(automatic.recordLine).toContain("from rates");
    expect(events[0]?.text).toContain("rates 0.05/0.48/0.01/0.05");
    expect(events[0]?.text).toContain("slot medium");
    expect(events[0]?.text).toContain("Held until");
    // The held current model is dropped from the pool, never proposed back.
    expect(breaker.fallbackAfterHold("deprecated", heldUntil)).toBe("moved");
    expect(moves[1]?.automatic).toMatchObject({ reason: "deprecated" });
    cards.dispose();
  });

  it("raises the first-mate fallback ask card with both models, other candidates and the hold (R5)", () => {
    // Intent: SCR-1596 review R5: a gated move names rates, slots, other healthy candidates and the hold.
    const { make } = setup();
    const cards = make();
    const seat = {
      boundAccountId: "acct_a",
      modelRef: () => ({ provider: deepseek.provider, id: deepseek.id }),
      refusals: { raiseStuckCard: vi.fn() },
      raiseSessionFailureCard: vi.fn(),
      moveFlagship: vi.fn(async () => {}),
    };
    const options = {
      availableModels: () => [deepseek, glm, lfmLow],
      quotaModels: () => undefined,
      slotsOf: (model: { id: string }) =>
        model.id === deepseek.id ? ["medium"] : model.id === glm.id ? ["high"] : ["low"],
      readsPictures: () => true,
      settings: {
        getFirstmateModel: () => ({ provider: deepseek.provider, id: deepseek.id }),
        getFirstmateMovedFrom: () => null,
        setFirstmateMovedFrom: vi.fn(),
      },
      flagship: {
        servesFirstmate: () => true,
        modelCost: (model: { id: string }) =>
          model.id === deepseek.id
            ? deepseek.rates
            : model.id === glm.id
              ? glm.rates
              : lfmLow.rates,
        modelServableAnywhere: (provider: string, id: string) =>
          !(provider === deepseek.provider && id === deepseek.id),
        deriveForProvider: (_provider: string, id: string) =>
          id === deepseek.id ? undefined : "acct_b",
        pause: () => undefined,
      },
      supervisor: { cards },
      broadcastEvent: vi.fn(),
    } as unknown as ConstructorParameters<typeof FirstmateBreaker>[0];
    const breaker = new FirstmateBreaker(options, seat as never);
    expect(breaker.fallbackAfterHold("rate_limit", Date.now() + 300_000)).toBe("asked");
    const card = cards.get(FIRSTMATE_FALLBACK_ASK_CARD_ID);
    expect(card?.body).toContain("rates 0.05/0.48/0.01/0.05");
    expect(card?.body).toContain("slot medium");
    expect(card?.body).toContain("glm-5.3-flash");
    expect(card?.body).toContain("lfm3-1.7b");
    expect(card?.body).toContain("Held until");
    expect(card?.actions.map((action) => action.id)).toContain("decline-fallback-ask");
    breaker.declineFallbackAsk();
    expect(cards.has(FIRSTMATE_FALLBACK_ASK_CARD_ID)).toBe(false);
    // Keep waiting keeps the same ask down for this hold.
    expect(breaker.fallbackAfterHold("rate_limit", Date.now() + 300_000)).toBe("asked");
    cards.dispose();
  });

  it("remembers the way back on a rate-limit move and forgets a deprecated one (R9)", () => {
    // Intent: SCR-1596 review R9: a timed-hold fallback is temporary, a deprecated one is not.
    let movedFrom: unknown = {
      providerId: "custom",
      accountId: "acct_a",
      class: "refused",
    };
    const settings = {
      getFirstmateModel: () => ({ provider: deepseek.provider, id: deepseek.id }),
      getFirstmateMovedFrom: () => movedFrom as never,
      setFirstmateMovedFrom: (next: unknown) => {
        movedFrom = next;
      },
    };
    const options = {
      settings,
      flagship: { pause: () => undefined },
    } as unknown as ConstructorParameters<typeof FirstmateBreaker>[0];
    const breaker = new FirstmateBreaker(options, {} as never);
    breaker.rememberMovedFrom("custom", { reason: "rate_limit" }, "acct_a", "custom");
    expect(movedFrom).toEqual({
      providerId: "custom",
      accountId: "acct_a",
      class: "no_headroom",
      model: deepseek.id,
    });
    breaker.rememberMovedFrom("custom", { reason: "deprecated" }, "acct_a", "custom");
    expect(movedFrom).toBeNull();
  });

  it("moves a crewmate on an allowed fallback and asks on a gated one (R2)", async () => {
    // Intent: SCR-1596 review R2: crew tasks move through TaskMoves and are announced; a gated one asks.
    const { make } = setup();
    const cards = make();
    const events: { text?: string }[] = [];
    const notes: { taskId: string; line: string }[] = [];
    const requestMove = vi.fn(async () => ({ ok: true }));
    const fetchCore = (models: FallbackCandidate[]) => ({
      options: {
        tasks: {
          get: (id: string) => ({ id, key: `T-${id}`, deviceId: "local" }),
          note: (taskId: string, line: string) => notes.push({ taskId, line }),
        },
        modelName: (model: { id: string }) =>
          model.id === deepseek.id ? "DeepSeek" : model.id === qwenFree.id ? "Qwen" : model.id,
        modelCost: (model: { id: string }) => models.find((entry) => entry.id === model.id)?.rates,
        router: {
          availableModels: () => models,
          slotsOf: (model: { id: string }) =>
            models.find((entry) => entry.id === model.id)?.slots ?? [],
        },
        accounts: { runOutTarget: () => undefined, onlyHeld: () => false },
        broadcastEvent: (event: { text?: string }) => events.push(event),
      },
      cards,
      moves: { requestMove },
    });
    const allowed = new CrewFallback(fetchCore([deepseek, qwenFree]) as never);
    const holdUntil = Date.now() + 300_000;
    expect(
      allowed.afterHold({
        taskId: "t1",
        accountId: "acct_a",
        model: { provider: deepseek.provider, id: deepseek.id },
        reason: "rate_limit",
        holdUntil,
      }),
    ).toBe("moved");
    expect(requestMove).toHaveBeenCalledWith("t1", {
      by: "firstmate",
      model: "custom/qwen4-35b",
    });
    await vi.waitFor(() => expect(events).toHaveLength(1));
    expect(events[0]?.text).toContain("T-t1");
    expect(events[0]?.text).toContain("rates 0.05/0.48/0.01/0.05");
    expect(events[0]?.text).toContain("slot medium");
    expect(events[0]?.text).toContain("Held until");
    expect(notes[0]?.line).toContain(
      "fallback custom/deepseek-v4-flash -> custom/qwen4-35b: rate_limit",
    );

    const gated = new CrewFallback(fetchCore([deepseek, glm, lfmLow]) as never);
    expect(
      gated.afterHold({
        taskId: "t2",
        accountId: "acct_a",
        model: { provider: deepseek.provider, id: deepseek.id },
        reason: "rate_limit",
        holdUntil,
      }),
    ).toBe("asked");
    const card = cards.get(crewFallbackAskCardId("t2"));
    expect(card?.body).toContain("rates 0.05/0.48/0.01/0.05");
    expect(card?.body).toContain("slot medium");
    expect(card?.body).toContain("Held until");
    expect(card?.actions.map((action) => action.id)).toEqual(["move-task-to", "keep-waiting"]);
    expect(card?.actions[0]).toMatchObject({
      default: true,
      effect: {
        kind: "host",
        op: "move-task-to",
        arg: "t2:custom/glm-5.3-flash",
      },
    });
    gated.decline("t2");
    expect(cards.has(crewFallbackAskCardId("t2"))).toBe(false);
    expect(
      gated.afterHold({
        taskId: "t2",
        accountId: "acct_a",
        model: { provider: deepseek.provider, id: deepseek.id },
        reason: "rate_limit",
        holdUntil,
      }),
    ).toBe("none");

    // Intent: SCR-1596 review R14: a refused crew move names the refusal's words, not unknown price.
    const refused = vi.fn(async () => ({
      ok: false,
      text: "T-t3 could not move: its project does not allow that model.",
    }));
    const refusing = new CrewFallback({
      ...fetchCore([deepseek, qwenFree]),
      moves: { requestMove: refused },
    } as never);
    expect(
      refusing.afterHold({
        taskId: "t3",
        accountId: "acct_a",
        model: { provider: deepseek.provider, id: deepseek.id },
        reason: "rate_limit",
        holdUntil,
      }),
    ).toBe("moved");
    expect(refused).toHaveBeenCalledWith("t3", {
      by: "firstmate",
      model: "custom/qwen4-35b",
    });
    await vi.waitFor(() => expect(cards.has(crewFallbackAskCardId("t3"))).toBe(true));
    const refusedCard = cards.get(crewFallbackAskCardId("t3"));
    expect(refusedCard?.body).toContain(
      "T-t3 could not move: its project does not allow that model.",
    );
    expect(refusedCard?.body).not.toContain("has no known price");
    expect(refusedCard?.actions.map((action) => action.id)).toEqual([
      "move-task-to",
      "keep-waiting",
    ]);
    cards.dispose();
  });
});
