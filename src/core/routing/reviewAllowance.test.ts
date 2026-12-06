import type { CatalogModelView } from "@shared/quota";
import { describe, expect, it } from "vitest";
import { route, type SlottedRef } from "./routingEngine";

// INF-9161, the captain's near-floor answer: a review leaves every other
// provider's model at 10% or less, or on credits, when a model of its
// builder's provider at the same level is above 10%. Otherwise the reviewer
// still goes to another provider, as before.

const CLAUDE = { provider: "anthropic-claude", id: "claude-opus-5-5" };
const SOL = { provider: "openai-codex", id: "gpt-6.1-sol" };
const GROK = { provider: "xai", id: "grok-4.5" };
const SONNET = { provider: "anthropic-claude", id: "claude-sonnet-5-5" };
const CATALOG_PROVIDER: Record<string, string> = {
  "anthropic-claude": "claude",
  "openai-codex": "codex",
  xai: "grok",
};

type Reading = Pick<
  CatalogModelView,
  "effectivePercentRemaining" | "spendPriority" | "lastsThroughReset" | "onCredits"
>;

/** Readings as the quota catalog carries them: room, conserve, near the floor, on credits, none. */
const READINGS = {
  room: { effectivePercentRemaining: 80, spendPriority: 0.6, lastsThroughReset: true },
  conserve: { effectivePercentRemaining: 35, spendPriority: -0.4, lastsThroughReset: false },
  floor: { effectivePercentRemaining: 4, spendPriority: -3.3, lastsThroughReset: false },
  atTen: { effectivePercentRemaining: 10, spendPriority: -2.1, lastsThroughReset: false },
  credits: { effectivePercentRemaining: 0, spendPriority: -5, onCredits: true },
  unread: {},
  scoreless: { effectivePercentRemaining: 60 },
} satisfies Record<string, Reading>;
type ReadingName = keyof typeof READINGS;

function review(models: [typeof CLAUDE, ReadingName][]) {
  const catalog: CatalogModelView[] = models.map(([ref, reading]) => ({
    provider: CATALOG_PROVIDER[ref.provider] as string,
    id: ref.id,
    label: ref.id,
    ...READINGS[reading],
  }));
  const refs = models.map(([ref]) => ref);
  const slotted: SlottedRef[] = refs.map((ref) => ({ ...ref, slot: "high" }));
  return route({
    catalog,
    available: refs,
    slotted,
    pins: [],
    bucket: "high",
    avoidProvider: CLAUDE.provider,
  });
}

describe("route - a review leaves a nearly spent provider (INF-9161)", () => {
  it("keeps the recorded review on Claude at 80% over Sol at 4%, and says so", () => {
    const decision = review([
      [CLAUDE, "room"],
      [SOL, "floor"],
    ]);
    expect(decision.choice).toEqual(CLAUDE);
    expect(decision.reviewer).toEqual({ outcome: "kept", passedOver: SOL });
    expect(decision.candidates.find((fact) => fact.model === SOL.id)?.status).toBe(
      "eligible at high, passed over for allowance",
    );
  });

  it("still sends the review to the other provider while it is above the floor, projected to run out", () => {
    const decision = review([
      [CLAUDE, "room"],
      [SOL, "conserve"],
    ]);
    expect(decision.choice).toEqual(SOL);
    expect(decision.reviewer).toEqual({ outcome: "away", passedOver: CLAUDE });
  });

  it("still sends the review to the other provider when both sides are at the floor", () => {
    const decision = review([
      [CLAUDE, "atTen"],
      [SOL, "floor"],
    ]);
    expect(decision.choice).toEqual(SOL);
    // Claude at 10% still ranked ahead of Sol at 4%, so the record names it.
    expect(decision.reviewer).toEqual({ outcome: "away", passedOver: CLAUDE });
  });

  it("moves the review to the builder's provider when the other one is on credits", () => {
    const decision = review([
      [CLAUDE, "conserve"],
      [SOL, "credits"],
    ]);
    expect(decision.choice).toEqual(CLAUDE);
    expect(decision.reviewer).toEqual({ outcome: "kept", passedOver: SOL });
  });

  it("never calls the pick the only candidate while a builder model it beat stood beside it", () => {
    const decision = review([
      [CLAUDE, "floor"],
      [SOL, "room"],
    ]);
    expect(decision.choice).toEqual(SOL);
    expect(decision.reviewer).toBeUndefined();
    expect(decision.decidedBy).toBe("band");
  });
});

/**
 * Bounded check (docs/routing.md, "Choosing a model"): every reading of one
 * or two builder-provider models and one or two other providers' models at a
 * level, run on route() itself. The rules, from INF-9161's approved plan:
 * 1. a review never starts on another provider's model at or below the
 *    floor (or on credits) while a builder-provider model at that level is
 *    above it;
 * 2. it never starts on the builder's provider while another provider's
 *    model at that level is above the floor or has no reading;
 * 3. when it stays on the builder's provider, it starts on one of the
 *    builder's models above the floor ("rank only the builder-provider
 *    entries above the floor").
 */
describe("route - the review's provider rule over every reading (bounded)", () => {
  const names = Object.keys(READINGS) as ReadingName[];
  const atFloor = (name: ReadingName) => {
    const reading: Reading = READINGS[name];
    return (
      reading.onCredits === true ||
      (typeof reading.effectivePercentRemaining === "number" &&
        reading.effectivePercentRemaining <= 10)
    );
  };
  const above = (name: ReadingName) => {
    const reading: Reading = READINGS[name];
    return (
      reading.onCredits !== true &&
      typeof reading.effectivePercentRemaining === "number" &&
      reading.effectivePercentRemaining > 10
    );
  };
  type Entry = [typeof CLAUDE, ReadingName];
  const builderSides: Entry[][] = [];
  const otherSides: Entry[][] = [];
  for (const a of names) {
    builderSides.push([[CLAUDE, a]]);
    otherSides.push([[SOL, a]]);
    for (const b of names) {
      builderSides.push([
        [CLAUDE, a],
        [SONNET, b],
      ]);
      otherSides.push([
        [SOL, a],
        [GROK, b],
      ]);
    }
  }
  const cases: Entry[][] = builderSides.flatMap((builders) =>
    otherSides.map((others) => [...builders, ...others]),
  );

  it(`holds for all ${cases.length} cases of one or two models on each side`, () => {
    const broken: string[] = [];
    for (const models of cases) {
      const decision = review(models);
      const builders = models.filter(([ref]) => ref.provider === CLAUDE.provider);
      const others = models.filter(([ref]) => ref.provider !== CLAUDE.provider);
      const builderAbove = builders.some(([, name]) => above(name));
      const picked = models.find(
        ([ref]) => ref.provider === decision.choice?.provider && ref.id === decision.choice.id,
      );
      const label = models.map(([ref, name]) => `${ref.id}:${name}`).join(" ");
      if (!picked) {
        broken.push(`${label}: nothing picked`);
        continue;
      }
      const onBuilder = picked[0].provider === CLAUDE.provider;
      if (!onBuilder && atFloor(picked[1]) && builderAbove)
        broken.push(`${label}: rule 1, picked ${picked[0].id} at the floor`);
      if (onBuilder && others.some(([, name]) => !atFloor(name)))
        broken.push(`${label}: rule 2, stayed on the builder's provider`);
      if (onBuilder && builderAbove && !above(picked[1]))
        broken.push(`${label}: rule 3, kept on ${picked[0].id} below the floor`);
    }
    expect(broken).toEqual([]);
  });
});
