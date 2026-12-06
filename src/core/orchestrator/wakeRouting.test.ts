import type { Card } from "@shared/cards";
import { WAKE_DIGEST_CARD_ID, wakeInterruptCardId } from "@shared/wakeTiers";
import { describe, expect, it } from "vitest";
import { openInMemoryDatabase } from "../storage/db";
import type { RecordedRun, ScheduleRecord } from "../storage/scheduleStore";
import { WakeTierStore } from "../storage/wakeTierStore";
import { DIGEST_FLUSH_HOUR, WakeRouting } from "./wakeRouting";

/**
 * Ambient automation's wake routing (docs/automation.md, "Wake tiers"):
 * nothing-new runs never surface, digest outcomes batch into one daily
 * card, real news interrupts on its own card, and every correction the
 * captain makes on either card is recorded where the next tier question
 * reads it. These drive the real store and routing with a scripted
 * decision model.
 */

type Raised = Omit<Card, "author" | "priority" | "status" | "createdAt">;

function run(id: number, input: { scheduleId?: string; tasks?: string[] } = {}): RecordedRun {
  return {
    id,
    scheduleId: input.scheduleId ?? "rule-1",
    revision: 1,
    plannedAt: 0,
    firedAt: 0,
    catchUp: false,
    missed: 0,
    prompt: "prompt",
    inboxId: null,
    delivery: "handled",
    settledAt: 0,
    cancelReason: null,
    tasks: input.tasks ?? [],
    cards: [],
  };
}

function record(input: { id?: string; name?: string } = {}): ScheduleRecord {
  return {
    id: input.id ?? "rule-1",
    spec: { kind: "every", minutes: 60 },
    prompt: "Check the feed each hour.",
    nextFire: 0,
    createdAt: 0,
    state: "enabled",
    revision: 1,
    ...(input.name ? { name: input.name } : {}),
  };
}

function setup(input: { tier?: string; on?: boolean; now?: number } = {}) {
  const db = openInMemoryDatabase();
  const store = new WakeTierStore(db);
  const raised = new Map<string, Raised>();
  const factsSeen: Record<string, string>[] = [];
  const routing = new WakeRouting({
    models: {
      allowsUse: () => input.on !== false,
      decide: async (_caller, state) => {
        factsSeen.push(state.facts as Record<string, string>);
        return {
          tier: {
            value: input.tier ?? "digest",
            outcome: "answered",
            version: "1-000000000000",
          },
        };
      },
    },
    store,
    cards: {
      raiseHostCard: (card) => raised.set(card.id, card),
      withdrawHostCard: (id) => void raised.delete(id),
    },
    now: () => input.now ?? Date.UTC(2026, 10, 17, 16, 0),
    ruleName: () => "Weekly audit",
  });
  return { store, raised, routing, factsSeen };
}

async function settled(
  routing: WakeRouting,
  input: { runId?: number; found?: string; scheduleId?: string } = {},
) {
  const theRun = run(input.runId ?? 1, { scheduleId: input.scheduleId });
  routing.settled(
    theRun,
    record({ id: input.runId !== undefined ? theRun.scheduleId : "rule-1", name: "Weekly audit" }),
    input.found,
  );
  // The sort runs beside the settle; the test's model answers at once.
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
}

describe("WakeRouting", () => {
  it("a run that ended without closing words acts silently and reaches no model", async () => {
    const { store, raised, routing, factsSeen } = setup({ tier: "interrupt" });
    await settled(routing, { found: undefined });
    expect(factsSeen).toEqual([]);
    expect(store.ofRun(1)?.tier).toBe("silent");
    expect(store.ofRun(1)?.source).toBe("default");
    expect(raised.size).toBe(0);
  });

  it("a digest outcome waits for the flush: nothing surfaces at the settle", async () => {
    const { store, raised, routing } = setup({ tier: "digest" });
    await settled(routing, { found: "Found: two dependencies updated." });
    expect(store.ofRun(1)?.tier).toBe("digest");
    expect(store.ofRun(1)?.source).toBe("model");
    expect(raised.size).toBe(0);
  });

  it("an interrupt outcome raises one card naming the rule and what it found", async () => {
    const { raised, routing } = setup({ tier: "interrupt" });
    await settled(routing, { found: "Found: the deploy key expires tomorrow." });
    const card = raised.get(wakeInterruptCardId(1));
    expect(card).toBeDefined();
    expect(card?.title).toContain("Weekly audit");
    expect(card?.body).toContain("the deploy key expires tomorrow");
    expect(
      card?.actions.map((action) =>
        action.effect?.kind === "host" ? action.effect.op : undefined,
      ),
    ).toEqual([undefined, "wake-quieter", "wake-silence-rule"]);
  });

  it("never surfaces the same run twice", async () => {
    const { raised, routing, store } = setup({ tier: "interrupt" });
    await settled(routing, { found: "Found: news." });
    await settled(routing, { found: "Found: news." });
    expect(store.ofRun(1)).toBeDefined();
    expect(raised.size).toBe(1);
  });

  it("the digest flushes once its hour passed, one card for the batch", async () => {
    // Two in the afternoon, in this computer's zone: both wait for the
    // next morning's flush, since today's hour passed.
    const afternoon = new Date(2026, 10, 17, 15, 0).getTime();
    const { store, raised, routing } = setup({ tier: "digest", now: afternoon });
    await settled(routing, { runId: 1, found: "Found: first." });
    await settled(routing, { runId: 2, found: "Found: second." });
    routing.tick(afternoon + 60 * 1000);
    expect(raised.size).toBe(0);
    // The morning after, past the flush hour, both join the one card.
    const nextMorning = new Date(2026, 10, 18, DIGEST_FLUSH_HOUR + 1, 0).getTime();
    routing.tick(nextMorning);
    const digest = raised.get(WAKE_DIGEST_CARD_ID);
    expect(digest).toBeDefined();
    expect(digest?.body).toContain("first");
    expect(digest?.body).toContain("second");
    expect(store.ofRun(1)?.digestedAt).toBeDefined();
    expect(store.ofRun(2)?.digestedAt).toBeDefined();
    // Flushed items never surface again.
    raised.clear();
    routing.tick(nextMorning + 60 * 1000);
    expect(raised.size).toBe(0);
  });

  it("an outcome settled in the morning before the flush joins that same flush", async () => {
    const early = new Date(2026, 10, 17, DIGEST_FLUSH_HOUR - 1, 30).getTime();
    const { store, raised, routing } = setup({ tier: "digest", now: early });
    await settled(routing, { runId: 1, found: "Found: early news." });
    routing.tick(early + 60 * 1000);
    expect(raised.size).toBe(0);
    routing.tick(new Date(2026, 10, 17, DIGEST_FLUSH_HOUR, 1).getTime());
    expect(raised.get(WAKE_DIGEST_CARD_ID)?.body).toContain("early news");
    expect(store.ofRun(1)?.digestedAt).toBeDefined();
  });

  it("the digest's ticked rows record louder corrections the next question reads", async () => {
    const { store, raised, routing, factsSeen } = setup({ tier: "digest" });
    await settled(routing, { runId: 1, found: "Found: first." });
    store.markDigested([1], Date.UTC(2026, 10, 17, 8, 0));
    expect(raised.size).toBe(0);
    routing.digestAnswer([{ name: "louder", values: ["1"], changed: true }]);
    const corrections = store.correctionsOf("rule-1");
    expect(corrections).toHaveLength(1);
    expect(corrections[0]?.correction).toBe("louder");
    expect(corrections[0]?.text).toContain("should interrupt");
    // The next outcome's question carries the correction.
    await settled(routing, { runId: 2, found: "Found: second." });
    expect(factsSeen.at(-1)?.owner_corrections).toContain("should interrupt");
  });

  it("the interrupt card's quieter and silence record quieter corrections", async () => {
    const { store, routing } = setup({ tier: "interrupt" });
    await settled(routing, { found: "Found: news." });
    routing.quieter("1");
    expect(store.correctionsOf("rule-1").map((row) => row.correction)).toEqual(["quieter"]);
    routing.silenceRule("rule-1");
    const corrections = store.correctionsOf("rule-1");
    expect(corrections).toHaveLength(2);
    expect(corrections[1]?.text).toContain("Never interrupt");
  });

  it("a use that is off still tiers the outcome on the quiet default", async () => {
    const { store, routing } = setup({ on: false });
    await settled(routing, { found: "Found: something small." });
    expect(store.ofRun(1)?.tier).toBe("digest");
    expect(store.ofRun(1)?.source).toBe("default");
    expect(store.ofRun(1)?.reason).toBe("use-off");
  });

  /**
   * The rule this change rests on (SCR-334, piece 3: "real news interrupts
   * you now"): an outcome reaches the captain as an interrupt only when the
   * decision model itself answered interrupt, the use is on, and the run
   * ended with words. Attention is the protected resource, so every other
   * combination stays quiet. The expected answer below is worked out from
   * that rule alone, never from the code.
   */
  it("interrupts only on the model's own answered interrupt, across every combination", async () => {
    const outcomes = ["answered", "failed", "abstained"] as const;
    const values = ["interrupt", "digest", "silent", "unclear"] as const;
    const rounds = outcomes.flatMap((outcome) =>
      values.flatMap((value) =>
        [true, false].flatMap((on) =>
          [undefined, "Found: news."].map((found) => ({ outcome, value, on, found })),
        ),
      ),
    );
    expect(rounds).toHaveLength(3 * 4 * 2 * 2);
    // One store and one routing for every round; each round settles its own
    // run, so no row collides and the database opens once.
    const store = new WakeTierStore(openInMemoryDatabase());
    const raised = new Map<string, Raised>();
    let current = rounds[0];
    const routing = new WakeRouting({
      models: {
        allowsUse: () => current.on,
        decide: async () => ({
          tier: {
            value: current.value,
            outcome: current.outcome,
            version: "1-000000000000",
          },
        }),
      },
      store,
      cards: {
        raiseHostCard: (card) => raised.set(card.id, card),
        withdrawHostCard: (id) => void raised.delete(id),
      },
      now: () => Date.UTC(2026, 10, 17, 16, 0),
      ruleName: () => "Weekly audit",
    });
    for (const [index, round] of rounds.entries()) {
      current = round;
      routing.settled(run(index + 1), record({ name: "Weekly audit" }), round.found);
      await new Promise((resolve) => setImmediate(resolve));
      const shouldInterrupt =
        round.on && round.outcome === "answered" && round.value === "interrupt" && !!round.found;
      expect({ ...round, interrupted: raised.has(wakeInterruptCardId(index + 1)) }).toEqual({
        ...round,
        interrupted: shouldInterrupt,
      });
    }
  });

  it("a rule's rows go with it, but a digest item already waiting still surfaces", async () => {
    const { store, routing } = setup({ tier: "digest" });
    await settled(routing, { runId: 1, found: "Found: first." });
    routing.dropRule("rule-1");
    expect(store.correctionsOf("rule-1")).toEqual([]);
    expect(store.ofRun(1)?.tier).toBe("digest");
    store.record({
      runId: 2,
      scheduleId: "rule-1",
      at: Date.UTC(2026, 10, 16, 8, 0),
      tier: "silent",
      source: "model",
      found: "",
    });
    routing.dropRule("rule-1");
    expect(store.ofRun(2)).toBeUndefined();
  });
});
