import { describe, expect, it } from "vitest";
import type { UsageWrapped } from "./usageWrapped";
import {
  drawnDays,
  LEAD_NUMBERS,
  LOOK_ROOM,
  placeChoices,
  presentNumbers,
  shownNumbers,
  swapNumbers,
  WRAPPED_DEFAULTS,
  WRAPPED_LOOKS,
  WRAPPED_NUMBERS,
  type WrappedLook,
  type WrappedNumber,
  wrappedChoices,
} from "./wrappedPicture";

// The approved Wrapped plan's rules for numbers on the picture: pressing a
// number opens the numbers that can go there, picking one swaps the two,
// each look shows only the numbers it has room for, and Reset numbers
// restores the plan's default order.

/** Every subset of the numbers, as the reads a record can answer: 2^11 of them. */
function everyPresentSet(): ReadonlySet<WrappedNumber>[] {
  const sets: ReadonlySet<WrappedNumber>[] = [];
  for (let mask = 0; mask < 1 << WRAPPED_NUMBERS.length; mask++) {
    sets.push(new Set(WRAPPED_NUMBERS.filter((_, bit) => (mask >> bit) & 1)));
  }
  return sets;
}

function isPermutationOf(next: readonly WrappedNumber[], order: readonly WrappedNumber[]): boolean {
  return next.length === order.length && [...next].sort().join() === [...order].sort().join();
}

/** Every rule a swap from `order` must keep, or the first one it breaks. */
function brokenRule(
  look: WrappedLook,
  order: readonly WrappedNumber[],
  present: ReadonlySet<WrappedNumber>,
): string | undefined {
  const shown = shownNumbers(look, order, present);
  const leads = [...present].some((number) => LEAD_NUMBERS.has(number));
  if (new Set(shown).size !== shown.length) return "a number shows twice";
  if (shown.some((number) => !present.has(number))) return "an absent number shows";
  if (shown.length !== Math.min(LOOK_ROOM[look], present.size)) return "the look is not full";
  if (leads && shown[0] && !LEAD_NUMBERS.has(shown[0])) return "the lead cannot lead";
  if (look === "orbit" && present.has("peak") && shown[0] !== "peak") return "orbit lost peak";
  for (const [place, here] of shown.entries()) {
    for (const choice of placeChoices(look, order, present, place)) {
      const next = swapNumbers(order, here, choice);
      const after = shownNumbers(look, next, present);
      if (!isPermutationOf(next, order)) return "a swap lost or added a number";
      if (after[place] !== choice) return `${choice} did not land in place ${place}`;
      if (after.join() === shown.join()) return "a choice left the picture unchanged";
      if (swapNumbers(next, choice, here).join() !== order.join()) return "a swap does not undo";
    }
  }
  return undefined;
}

describe("the numbers on a Wrapped picture", () => {
  it("keep every rule for each read, look and swap from the default order", () => {
    // Bounded check: all 2048 present sets x 3 looks x every place x every offered choice.
    const broken: string[] = [];
    for (const present of everyPresentSet()) {
      for (const look of WRAPPED_LOOKS) {
        const rule = brokenRule(look, WRAPPED_DEFAULTS.order, present);
        if (rule) broken.push(`${look} [${[...present]}]: ${rule}`);
      }
    }
    expect(broken.slice(0, 5)).toEqual([]);
  });

  it("keep every rule two swaps deep with every number present", () => {
    const present = new Set(WRAPPED_NUMBERS);
    const broken: string[] = [];
    for (const look of WRAPPED_LOOKS) {
      const first = shownNumbers(look, WRAPPED_DEFAULTS.order, present);
      for (const [place, here] of first.entries()) {
        for (const choice of placeChoices(look, WRAPPED_DEFAULTS.order, present, place)) {
          const order = swapNumbers(WRAPPED_DEFAULTS.order, here, choice);
          const rule = brokenRule(look, order, present);
          if (rule) broken.push(`${look} after ${here}->${choice}: ${rule}`);
        }
      }
    }
    expect(broken.slice(0, 5)).toEqual([]);
  });

  it("open on the plan's order: tasks leads Tiles with the next four after it", () => {
    const present = new Set(WRAPPED_NUMBERS);
    expect(shownNumbers("tiles", WRAPPED_DEFAULTS.order, present)).toEqual([
      "tasks",
      "day",
      "cost",
      "course",
      "hours",
    ]);
    expect(shownNumbers("orbit", WRAPPED_DEFAULTS.order, present)).toEqual([
      "peak",
      "tasks",
      "day",
      "cost",
    ]);
  });

  it("offer the lead only numbers that can lead", () => {
    const present = new Set(WRAPPED_NUMBERS);
    expect(placeChoices("tiles", WRAPPED_DEFAULTS.order, present, 0)).toEqual([
      "cost",
      "course",
      "hours",
      "peak",
      "merged",
      "tokens",
    ]);
  });
});

const read: UsageWrapped = {
  query: { period: "year" },
  since: new Date(2026, 0, 1).getTime(),
  at: new Date(2026, 11, 4, 12).getTime(),
  firstDay: "2026-11-10",
  lastDay: "2026-12-04",
  finished: 212,
  decisions: { made: 140, kept: 101, changed: 39 },
  bestDay: 2,
  models: [],
  crewMs: 3_600_000 * 41,
  peakCrew: 6,
  days: Array.from({ length: 338 }, (_, i) => {
    const date = new Date(2026, 0, 1 + i);
    const iso = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    return { date: iso, finished: iso >= "2026-11-10" ? 8 : 0 };
  }),
};

describe("a Wrapped read", () => {
  it("leaves out the numbers nothing recorded, so they never show", () => {
    expect([...presentNumbers(read)].sort()).toEqual(
      ["calls", "course", "day", "hours", "peak", "tasks"].sort(),
    );
  });

  it("draws only its own days when the record spans under 100 days", () => {
    // November 10 through December 4 is 25 days.
    expect(drawnDays(read)).toHaveLength(25);
    expect(drawnDays({ ...read, firstDay: "2026-01-01" })).toHaveLength(338);
  });
});

// The approved Wrapped plan (INF-8916): "The app remembers" the options. A
// saved look, colors or number this build does not know falls back to the
// plan's own, and the order always holds every number once.
describe("Wrapped's saved options", () => {
  it("open on the plan's defaults before anything is saved", () => {
    expect(wrappedChoices(undefined)).toEqual({
      look: "tiles",
      colors: "space",
      period: "year",
      name: "",
      order: WRAPPED_DEFAULTS.order,
    });
  });

  it("keep the saved order and add every number it lacks after it, once", () => {
    const choices = wrappedChoices({
      look: "orbit",
      colors: "postcard",
      period: "all",
      name: "@ada",
      order: ["peak", "streak-days", "tasks", "peak"],
    });
    expect(choices).toMatchObject({ look: "orbit", colors: "space", period: "all", name: "@ada" });
    expect(choices.order).toEqual([
      "peak",
      "tasks",
      "day",
      "cost",
      "course",
      "hours",
      "merged",
      "run",
      "models",
      "calls",
      "tokens",
    ]);
  });
});
