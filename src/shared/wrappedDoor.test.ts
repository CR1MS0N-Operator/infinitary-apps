import { afterEach, describe, expect, it } from "vitest";
import { nextWrappedDay, wrappedDay, wrappedDoor } from "./wrappedDoor";

// INF-9541's approved plan, part 1, answer "In December only": the top bar's
// Wrapped door shows in local December from the first finished task,
// labelled until Wrapped opened that December, then an icon.

const ZONES = ["America/Los_Angeles", "Asia/Tokyo"] as const;
const HOUR = 3_600_000;

let zone: string | undefined;
function inZone(name: string): void {
  zone ??= process.env.TZ ?? "";
  process.env.TZ = name;
}
afterEach(() => {
  if (zone === undefined) return;
  if (zone === "") delete process.env.TZ;
  else process.env.TZ = zone;
  zone = undefined;
});

/** The local calendar day of `at` in `timeZone`, read by Intl rather than the code under test. */
function localDay(at: number, timeZone: string): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).formatToParts(at);
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return { year: part("year"), month: part("month"), day: part("day") };
}

describe("wrappedDoor at the month edges", () => {
  // Typed instants: one minute either side of local December's edges, in each zone.
  const edges = {
    "America/Los_Angeles": {
      lastOfNovember: Date.parse("2028-12-01T07:59:00Z"),
      firstOfDecember: Date.parse("2028-12-01T08:00:00Z"),
      lastOfDecember: Date.parse("2029-01-01T07:59:00Z"),
      firstOfJanuary: Date.parse("2029-01-01T08:00:00Z"),
    },
    "Asia/Tokyo": {
      lastOfNovember: Date.parse("2028-11-30T14:59:00Z"),
      firstOfDecember: Date.parse("2028-11-30T15:00:00Z"),
      lastOfDecember: Date.parse("2028-12-31T14:59:00Z"),
      firstOfJanuary: Date.parse("2028-12-31T15:00:00Z"),
    },
  } as const;

  for (const name of ZONES) {
    it(`opens on December 1 00:00 and closes on January 1 00:00 in ${name}`, () => {
      inZone(name);
      const at = edges[name];
      expect(wrappedDoor(at.lastOfNovember, 3, null)).toBeNull();
      expect(wrappedDoor(at.firstOfDecember, 3, null)).toBe("label");
      expect(wrappedDoor(at.lastOfDecember, 3, null)).toBe("label");
      expect(wrappedDoor(at.firstOfJanuary, 3, null)).toBeNull();
      expect(wrappedDay(at.firstOfDecember)).toBe("2028-12-01");
      expect(wrappedDay(at.lastOfDecember)).toBe("2028-12-31");
      expect(nextWrappedDay(at.lastOfDecember)).toBe(at.firstOfJanuary);
    });
  }

  it("shows nothing before the first finished task", () => {
    inZone("America/Los_Angeles");
    expect(wrappedDoor(Date.parse("2028-12-10T20:00:00Z"), 0, null)).toBeNull();
  });

  it("turns to the icon only for an opening in this December", () => {
    inZone("America/Los_Angeles");
    const at = Date.parse("2028-12-10T20:00:00Z");
    expect(wrappedDoor(at, 1, "2028-12-02")).toBe("icon");
    expect(wrappedDoor(at, 1, "2027-12-20")).toBe("label");
    expect(wrappedDoor(at, 1, "2028-11-30")).toBe("label");
  });
});

describe("wrappedDoor, bounded over every hour of 2027 and the leap year 2028", () => {
  // Every hour from 2026-12-31 to 2029-01-02 UTC, in two zones, with no task
  // finished or one, and no opening, an opening in that December, last
  // December, or this November.
  const start = Date.parse("2026-12-31T00:00:00Z");
  const end = Date.parse("2029-01-02T00:00:00Z");
  for (const name of ZONES) {
    it(`matches the calendar in ${name}`, () => {
      inZone(name);
      let cases = 0;
      for (let at = start; at < end; at += HOUR) {
        const { year, month } = localDay(at, name);
        const openings: Array<[string | null, boolean]> = [
          [null, false],
          [`${year}-12-05`, true],
          [`${year - 1}-12-05`, false],
          [`${year}-11-28`, false],
        ];
        for (const finished of [0, 1]) {
          for (const [openedOn, thisDecember] of openings) {
            const expected =
              month !== 12 || finished === 0 ? null : thisDecember ? "icon" : "label";
            expect(wrappedDoor(at, finished, openedOn)).toBe(expected);
            cases++;
          }
        }
      }
      // 733 days (2026-12-31, 2027, leap 2028, 2029-01-01) of 24 hours, eight cases each.
      expect(cases).toBe(733 * 24 * 8);
    });
  }
});
