import { inLanguage } from "@shared/i18n/current";
import type { UsageWrapped } from "@shared/usageWrapped";
import { describe, expect, it } from "vitest";
import { figurePhrase, wrappedFigure, wrappedStamp } from "./wrappedWords";

// The approved Wrapped plan: the longest run shows on the picture only, in
// days, and always with its unit, since a bare "23" read as unclear.
const read: UsageWrapped = {
  query: { period: "year" },
  since: 0,
  at: 0,
  models: [],
  days: [],
  longestRunDays: 23,
};

describe("the longest run on a Wrapped picture", () => {
  it("carries its unit", () => {
    const figure = wrappedFigure("run", read);
    expect(figure && { value: figure.value, unit: figure.unit }).toEqual({
      value: "23",
      unit: "days",
    });
    expect(figure && figurePhrase(figure)).toBe("Longest run: 23 days");
  });

  it("says one day in the singular", () => {
    expect(wrappedFigure("run", { ...read, longestRunDays: 1 })?.unit).toBe("day");
  });
});

// The approved Wrapped plan: a number with nothing recorded is absent, never zero.
describe("a number with nothing recorded", () => {
  it("has no figure, as it has no place on the picture", () => {
    expect(wrappedFigure("cost", { ...read, cost: 0 })).toBeUndefined();
    expect(wrappedFigure("tokens", { ...read, tokens: 0 })).toBeUndefined();
    expect(wrappedFigure("models", read)).toBeUndefined();
  });
});

// The live proof of the Wrapped view: a German and a Japanese picture drew
// $1,444.80 as 1444,8 $ and $1444.8, a tenth of a dollar on a rough estimate.
describe("an estimated cost below the language's short forms", () => {
  it("draws whole dollars", () => {
    const cost = { ...read, cost: 1444.8 };
    expect(inLanguage("de", () => wrappedFigure("cost", cost)?.value)).toBe("1.445\u00a0$");
    expect(inLanguage("ja", () => wrappedFigure("cost", cost)?.value)).toBe("$1,445");
  });

  it("keeps the short form where the language has one", () => {
    expect(wrappedFigure("cost", { ...read, cost: 1444.8 })?.value).toBe("$1.4K");
  });
});

// The careful review of the Wrapped view: an all-time record over two years
// read like part of one year, so its corner names each day's year.
describe("the corner stamp of a Wrapped picture", () => {
  it("names the years of a record that spans two", () => {
    expect(
      wrappedStamp({
        ...read,
        query: { period: "all" },
        firstDay: "2025-03-03",
        lastDay: "2026-12-04",
      }),
    ).toBe("Mar 3, 2025 – Dec 4, 2026");
  });

  it("leaves the year out within one year", () => {
    expect(
      wrappedStamp({
        ...read,
        query: { period: "all" },
        firstDay: "2026-03-03",
        lastDay: "2026-12-04",
      }),
    ).toBe("Mar 3 – Dec 4");
  });
});
