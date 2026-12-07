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
  // A handled run's own row, which production always has before its outcome
  // sorts; `found` is what the turn's closing words left, and `settledAt`
  // the moment it settled.
  const handledRun = (
    id: number,
    found: string | null,
    scheduleId = "rule-1",
    settledAt = Date.now(),
  ): number => {
    db.prepare(
      `INSERT OR IGNORE INTO schedule_runs (id, schedule_id, revision, planned_at, fired_at, catch_up, missed, prompt, delivery, found, settled_at)
       VALUES (?, ?, ?, 0, 0, 0, 0, 'prompt', 'handled', ?, ?)`,
    ).run(id, scheduleId, id, found, settledAt);
    return id;
  };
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
    },
    now: () => input.now ?? Date.UTC(2026, 10, 17, 16, 0),
    ruleName: () => "Weekly audit",
  });
  return { store, raised, routing, factsSeen, handledRun };
}

async function settled(
  world: {
    routing: WakeRouting;
    handledRun: (
      id: number,
      found: string | null,
      scheduleId?: string,
      settledAt?: number,
    ) => number;
  },
  input: { runId?: number; found?: string; scheduleId?: string } = {},
) {
  const theRun = run(input.runId ?? 1, { scheduleId: input.scheduleId });
  world.handledRun(theRun.id, input.found ?? null, theRun.scheduleId);
  world.routing.settled(
    theRun,
    record({ id: theRun.scheduleId, name: "Weekly audit" }),
    input.found,
  );
  // The sort runs beside the settle; the test's model answers at once.
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
}

describe("WakeRouting", () => {
  it("a run that ended without closing words acts silently and reaches no model", async () => {
    const world = setup({ tier: "interrupt" });
    const { store, raised, factsSeen } = world;
    await settled(world, { found: undefined });
    expect(factsSeen).toEqual([]);
    expect(store.ofRun(1)?.tier).toBe("silent");
    expect(store.ofRun(1)?.source).toBe("default");
    expect(raised.size).toBe(0);
  });

  it("a digest outcome waits for the flush: nothing surfaces at the settle", async () => {
    const world = setup({ tier: "digest" });
    const { store, raised } = world;
    await settled(world, { found: "Found: two dependencies updated." });
    expect(store.ofRun(1)?.tier).toBe("digest");
    expect(store.ofRun(1)?.source).toBe("model");
    expect(raised.size).toBe(0);
  });

  it("an interrupt outcome raises one card naming the rule and what it found", async () => {
    const world = setup({ tier: "interrupt" });
    const { raised } = world;
    await settled(world, { found: "Found: the deploy key expires tomorrow." });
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
    const world = setup({ tier: "interrupt" });
    const { raised, store } = world;
    await settled(world, { found: "Found: news." });
    await settled(world, { found: "Found: news." });
    expect(store.ofRun(1)).toBeDefined();
    expect(raised.size).toBe(1);
  });

  it("the digest flushes once its hour passed, one card for the batch", async () => {
    // Two in the afternoon, in this computer's zone: both wait for the
    // next morning's flush, since today's hour passed.
    const afternoon = new Date(2026, 10, 17, 15, 0).getTime();
    const world = setup({ tier: "digest", now: afternoon });
    const { store, raised, routing } = world;
    await settled(world, { runId: 1, found: "Found: first." });
    await settled(world, { runId: 2, found: "Found: second." });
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
    const world = setup({ tier: "digest", now: early });
    const { store, raised, routing } = world;
    await settled(world, { runId: 1, found: "Found: early news." });
    routing.tick(early + 60 * 1000);
    expect(raised.size).toBe(0);
    routing.tick(new Date(2026, 10, 17, DIGEST_FLUSH_HOUR, 1).getTime());
    expect(raised.get(WAKE_DIGEST_CARD_ID)?.body).toContain("early news");
    expect(store.ofRun(1)?.digestedAt).toBeDefined();
  });

  it("the digest's ticked rows record louder corrections the next question reads", async () => {
    const world = setup({ tier: "digest" });
    const { store, raised, routing, factsSeen } = world;
    await settled(world, { runId: 1, found: "Found: first." });
    store.markDigested([1], Date.UTC(2026, 10, 17, 8, 0));
    expect(raised.size).toBe(0);
    routing.digestAnswer([{ name: "louder", values: ["1"], changed: true }]);
    const corrections = store.correctionsOf("rule-1");
    expect(corrections).toHaveLength(1);
    expect(corrections[0]?.correction).toBe("louder");
    expect(corrections[0]?.text).toContain("should interrupt");
    // The next outcome's question carries the correction.
    await settled(world, { runId: 2, found: "Found: second." });
    expect(factsSeen.at(-1)?.owner_corrections).toContain("should interrupt");
  });

  it("the interrupt card's quieter and silence record quieter corrections", async () => {
    const world = setup({ tier: "interrupt" });
    const { store, routing } = world;
    await settled(world, { found: "Found: news." });
    routing.quieter("1");
    expect(store.correctionsOf("rule-1").map((row) => row.correction)).toEqual(["quieter"]);
    routing.silenceRule("rule-1");
    const corrections = store.correctionsOf("rule-1");
    expect(corrections).toHaveLength(2);
    expect(corrections[1]?.text).toContain("Never interrupt");
  });

  it("a use that is off still tiers the outcome on the quiet default", async () => {
    const world = setup({ on: false });
    const { store } = world;
    await settled(world, { found: "Found: something small." });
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
    // One store for every round so the database opens once; each round gets
    // its own routing whose model answers with that round's answer.
    const db = openInMemoryDatabase();
    const store = new WakeTierStore(db);
    const raised = new Map<string, Raised>();
    const handledRun = (id: number, found: string | null): number => {
      db.prepare(
        `INSERT INTO schedule_runs (id, schedule_id, revision, planned_at, fired_at, catch_up, missed, prompt, delivery, found)
         VALUES (?, 'rule-1', ?, 0, 0, 0, 0, 'prompt', 'handled', ?)`,
      ).run(id, id, found);
      return id;
    };
    for (const [index, round] of rounds.entries()) {
      const routing = new WakeRouting({
        models: {
          allowsUse: () => round.on,
          decide: async () => ({
            tier: {
              value: round.value,
              outcome: round.outcome,
              version: "1-000000000000",
            },
          }),
        },
        store,
        cards: {
          raiseHostCard: (card) => raised.set(card.id, card),
        },
        now: () => Date.UTC(2026, 10, 17, 16, 0),
        ruleName: () => "Weekly audit",
      });
      handledRun(index + 1, round.found ?? null);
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
    const world = setup({ tier: "digest" });
    const { store, routing } = world;
    await settled(world, { runId: 1, found: "Found: first." });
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

  it("a deleted rule takes its interrupt rows and keeps only the digest one still waiting", async () => {
    const world = setup({ tier: "interrupt" });
    const { store, routing } = world;
    await settled(world, { runId: 1, found: "Found: news." });
    expect(store.ofRun(1)?.tier).toBe("interrupt");
    store.record({
      runId: 2,
      scheduleId: "rule-1",
      at: Date.UTC(2026, 10, 16, 8, 0),
      tier: "digest",
      source: "model",
      found: "Found: small news.",
    });
    routing.dropRule("rule-1");
    expect(store.ofRun(1)).toBeUndefined();
    expect(store.ofRun(2)?.tier).toBe("digest");
  });

  it("an outcome row goes once the 30-day rule took its run", async () => {
    const world = setup({ tier: "interrupt" });
    const { store, handledRun } = world;
    const runId = handledRun(1, null);
    await settled(world, { runId, found: "Found: news." });
    expect(store.ofRun(runId)?.tier).toBe("interrupt");
    store.trimSettled("rule-1");
    expect(store.ofRun(runId)?.tier).toBe("interrupt");
    // Rows go with the run rows the 30-day rule trims: a settled one and a
    // flushed digest one both, while a digest row still waiting for its
    // flush keeps its place so the batch still surfaces it.
    const rows: [number, "silent" | "digest", boolean][] = [
      [900, "silent", false],
      [901, "digest", true],
      [902, "digest", false],
    ];
    for (const [id, tier, flushed] of rows) {
      store.record({
        runId: id,
        scheduleId: "rule-1",
        at: Date.UTC(2026, 10, 16, 8, 0),
        tier,
        source: "default",
        found: tier === "digest" ? "Found: small news." : "",
      });
      if (flushed) store.markDigested([id], Date.UTC(2026, 10, 18, 7, 0));
    }
    store.trimSettled("rule-1");
    expect(rows.map(([id]) => [id, store.ofRun(id)?.tier])).toEqual([
      [900, undefined],
      [901, undefined],
      [902, "digest"],
    ]);
  });

  it("a quit while the sorting answers keeps the outcome in the digest", async () => {
    const world = setup({ tier: "interrupt" });
    const { store, raised } = world;
    const routing = new WakeRouting({
      models: {
        allowsUse: () => true,
        // The question never answers: the app quits first.
        decide: () => new Promise(() => {}),
      },
      store,
      cards: { raiseHostCard: (card) => raised.set(card.id, card) },
      now: () => Date.UTC(2026, 10, 17, 16, 0),
      ruleName: () => "Weekly audit",
    });
    world.handledRun(1, "Found: the deploy key expires.");
    routing.settled(run(1), record({ name: "Weekly audit" }), "Found: the deploy key expires.");
    expect(store.ofRun(1)?.tier).toBe("digest");
    expect(raised.size).toBe(0);
  });

  it("a start recovers a settled run whose tier row a quit cut short, never interrupting", async () => {
    const world = setup({ tier: "interrupt" });
    const { store, routing, raised, handledRun } = world;
    const withWords = handledRun(1, "Found: news from before the quit.");
    const without = handledRun(2, null);
    expect(store.ofRun(withWords)).toBeUndefined();
    routing.recover(["rule-1"]);
    expect(store.ofRun(withWords)?.tier).toBe("digest");
    expect(store.ofRun(withWords)?.source).toBe("default");
    expect(store.ofRun(withWords)?.found).toContain("news from before the quit");
    expect(store.ofRun(without)?.tier).toBe("silent");
    expect(raised.size).toBe(0);
    // A second start reads the same rows as sorted and changes nothing.
    routing.recover(["rule-1"]);
    expect(store.ofRun(withWords)?.source).toBe("default");
  });

  it("a start gives no tier to outcomes that settled before this version arrived", () => {
    const world = setup({ tier: "interrupt" });
    const { store, routing, handledRun } = world;
    // The history an older version settled had no sorting; only a run
    // settled after the cutover can have been cut short by a quit.
    const before = handledRun(1, "Found: an old outcome.", "rule-1", 0);
    const after = handledRun(2, "Found: news from the last moments.");
    routing.recover(["rule-1"]);
    expect(store.ofRun(before)).toBeUndefined();
    expect(store.ofRun(after)?.tier).toBe("digest");
  });

  it("the digest's Something else row opens a field, and its words become a louder correction", async () => {
    // Two in the afternoon: the item waits for the next morning's flush.
    const afternoon = new Date(2026, 10, 17, 15, 0).getTime();
    const world = setup({ tier: "digest", now: afternoon });
    const { store, raised, routing, factsSeen } = world;
    await settled(world, { runId: 1, found: "Found: first." });
    routing.tick(new Date(2026, 10, 18, DIGEST_FLUSH_HOUR + 1, 0).getTime());
    const body = raised.get(WAKE_DIGEST_CARD_ID)?.body ?? "";
    // The mark sits on the control the frame bridge reads - a checkbox of
    // the same question - so picking it opens the field the words go in.
    expect(body).toMatch(/<input[^>]*name="louder"[^>]*data-inf-write-in/);
    expect(body).not.toMatch(/<label[^>]*data-inf-write-in/);
    routing.digestAnswer([
      {
        name: "louder",
        values: [],
        changed: true,
        written: "Only tell me about failed deploys.",
      },
    ]);
    const corrections = store.correctionsOf("rule-1");
    expect(corrections).toHaveLength(1);
    expect(corrections[0]?.correction).toBe("louder");
    expect(corrections[0]?.text).toContain("Only tell me about failed deploys.");
    // The next outcome's question carries the captain's own words.
    await settled(world, { runId: 9, found: "Found: second." });
    expect(factsSeen.at(-1)?.owner_corrections).toContain("failed deploys");
  });
});
