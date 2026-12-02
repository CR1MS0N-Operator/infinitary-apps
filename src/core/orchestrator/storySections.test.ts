import { describe, expect, it } from "vitest";
import { screenReaderLookup } from "../../../tests/helpers/cardSectionRunbook";
import { pickFrom, seededRandom } from "../../../tests/helpers/seededRandom";
import { filledSections, unansweredAsk } from "./storySections";

/**
 * INF-8259's approved plan: a merge card section is a title, a place and a
 * body, declared in a runbook's own files or written by the crewmate. The
 * home fills a declared one once, when it saves the story. The rules, each
 * in one sentence:
 *
 * 1. A section's data reaches the card and the pull request only when it
 *    matches its runbook's schema; otherwise the story is refused, naming
 *    where the data is wrong.
 * 2. Every value from the data is escaped for where it lands, so data never
 *    becomes markup on the card or in the pull request.
 * 3. The merge card's foot counts exactly as many items as the list its
 *    runbook names.
 *
 * Property tests over generated data with a fixed seed, against a personal
 * runbook a person might write (tests/helpers/cardSectionRunbook.ts).
 */
const SEED = 20261201;
const CASES = 300;

const PAGES = [
  "Settings",
  "Sign in",
  "Task list",
  "Merge card",
  "Pull request <preview>",
  "Notes & tags",
];
// Words a person might type into a note, markup and Markdown punctuation included.
const NOTES = [
  "The button has no name",
  "Reads <b>bold</b> as text",
  "Says \"Save\" twice & skips the 'Cancel' link",
  "Heading *Draft* is read as [link](x)",
  "Focus jumps past the #search field_box",
  "Reads 3 > 2 and 1 < 2 correctly",
];

type Page = Record<string, string | number>;

/** A page entry, or one broken in a way the schema refuses, with the path a refusal names. */
function page(next: () => number, index: number): { entry: Page; wrong?: string } {
  const entry: Page = {
    page: pickFrom(next, PAGES),
    result: pickFrom(next, ["passed", "failed"]),
  };
  if (next() < 0.5) entry.note = pickFrom(next, NOTES);
  const roll = next();
  if (roll < 0.08) return { entry: { ...entry, result: "maybe" }, wrong: `pages.${index}.result` };
  if (roll < 0.16) {
    const { result: _dropped, ...rest } = entry;
    return { entry: rest, wrong: `pages.${index}.result` };
  }
  if (roll < 0.22) return { entry: { ...entry, page: "" }, wrong: `pages.${index}.page` };
  if (roll < 0.28) return { entry: { ...entry, score: 3 }, wrong: `pages.${index}` };
  return { entry };
}

function generated(next: () => number): { data: { pages: Page[] }; wrong?: string } {
  const count = 1 + Math.floor(next() * 6);
  const pages = Array.from({ length: count }, (_, index) => page(next, index));
  const wrong = pages.find((each) => each.wrong)?.wrong;
  return { data: { pages: pages.map((each) => each.entry) }, ...(wrong ? { wrong } : {}) };
}

const unescaped = (text: string, mark: RegExp) =>
  (text.replace(/\\[\s\S]/g, "").match(mark) ?? []).length;

describe("a declared section filled when the story is saved", () => {
  it("reaches the card and the pull request only when its data matches the schema", () => {
    const lookup = screenReaderLookup();
    const next = seededRandom(SEED);
    let refused = 0;
    for (let index = 0; index < CASES; index++) {
      const { data, wrong } = generated(next);
      const context = `case ${index} (seed ${SEED}): ${JSON.stringify(data)}`;
      const fill = () => filledSections([{ id: "screen-reader", data }], lookup);
      if (wrong) {
        refused++;
        expect(fill, context).toThrow(
          `the Screen reader section's data does not match sections/pages.schema.json: at ${wrong},`,
        );
        continue;
      }
      const [section] = fill();
      const pages = (data as { pages: Page[] }).pages;
      expect(section?.data, context).toEqual(data);
      expect(section?.card, context).toContain(`· ${pages.length} read aloud`);
      expect(section?.markdown, context).toContain(`· ${pages.length} read aloud`);
    }
    // The generated cases reach both sides of the rule.
    expect(refused).toBeGreaterThan(0);
    expect(refused).toBeLessThan(CASES);
  });

  it("escapes every value it draws, on the card and in the pull request", () => {
    const lookup = screenReaderLookup();
    const next = seededRandom(SEED + 1);
    for (let index = 0; index < CASES; index++) {
      const count = 1 + Math.floor(next() * 6);
      const pages = Array.from({ length: count }, () => ({
        page: pickFrom(next, PAGES),
        result: "failed",
        note: pickFrom(next, NOTES),
      }));
      const [section] = filledSections([{ id: "screen-reader", data: { pages } }], lookup);
      const context = `case ${index} (seed ${SEED + 1}): ${JSON.stringify(pages)}`;
      // The card template's own tags: section, p, strong twice, /p, ul, a li pair a page, /ul, /section.
      expect((section?.card.match(/</g) ?? []).length, context).toBe(8 + 2 * count);
      expect(section?.card, context).not.toMatch(/&(?!amp;|lt;|gt;|quot;|#39;)/);
      // The pull request template's own marks: the bold title, then a bullet a page.
      expect(unescaped(section?.markdown ?? "", /\*/g), context).toBe(4 + count);
      expect(unescaped(section?.markdown ?? "", /[<>[\]_#]/g), context).toBe(0);
    }
  });

  it("counts on the foot exactly the items of the list its runbook names", () => {
    const lookup = screenReaderLookup();
    const next = seededRandom(SEED + 2);
    for (let index = 0; index < 60; index++) {
      const count = 1 + Math.floor(next() * 6);
      const pages = Array.from({ length: count }, () => ({
        page: pickFrom(next, PAGES),
        result: "passed",
      }));
      const [section] = filledSections([{ id: "screen-reader", data: { pages } }], lookup);
      expect(section?.foot?.label).toEqual({ en: "Screen reader", de: "Bildschirmleser" });
      expect(section?.foot?.value).toEqual({
        en: count === 1 ? "1 page" : `${count} pages`,
        de: count === 1 ? "1 Seite" : `${count} Seiten`,
      });
    }
  });
});

describe("the crewmate's own section", () => {
  it("is drawn under its title, its card kept as written and its pull request lines escaped", () => {
    const [section] = filledSections(
      [
        {
          title: "Load test",
          place: "how-it-was-checked",
          card: "<p>Held 200 requests a second for ten minutes.</p>",
          text: ["Held 200 requests a second for 10 minutes.", "No request took over 1.5 s."],
        },
      ],
      () => undefined,
    );
    expect(section).toEqual({
      title: "Load test",
      place: "how-it-was-checked",
      card: "<h4>Load test</h4>\n<p>Held 200 requests a second for ten minutes.</p>",
      markdown:
        "**Load test**\n\nHeld 200 requests a second for 10 minutes\\.\n\nNo request took over 1\\.5 s\\.",
    });
  });
});

describe("a section a runbook asks for", () => {
  it("refuses a story without it, naming the section and its schema file, and a section no runbook declares", () => {
    const lookup = screenReaderLookup();
    const asks = [["screen-reader"]];
    expect(unansweredAsk([], asks, lookup)).toBe(
      "Refused: the guidance this task was served asks every story for the card section Screen reader (id screen-reader, its data matching sections/pages.schema.json in its runbook's folder), and this one gives none. Add it to sections as {id, data}. The story was not saved.",
    );
    const given = filledSections(
      [{ id: "screen-reader", data: { pages: [{ page: "Settings", result: "passed" }] } }],
      lookup,
    );
    expect(unansweredAsk(given, asks, lookup)).toBeUndefined();
    expect(unansweredAsk([], [], lookup)).toBeUndefined();
    expect(() => filledSections([{ id: "contrast", data: {} }], lookup)).toThrow(
      "no runbook that is on declares the card section contrast",
    );
  });

  it("skips an ask none of whose ids a runbook that is on declares now, so a story can still be saved", () => {
    const lookup = screenReaderLookup();
    // The runbook turned off since the ask was served, or a person's runbook asking for an id it never declares.
    expect(unansweredAsk([], [["contrast"]], lookup)).toBeUndefined();
    expect(unansweredAsk([], [["contrast", "screen-reader"]], lookup)).toContain(
      "the card section id contrast or Screen reader (id screen-reader,",
    );
  });
});
