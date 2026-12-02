import { describe, expect, it } from "vitest";
import { checkPartials, fillSectionTemplate, parseSectionTemplate } from "./sectionFill";

/**
 * INF-8259's approved plan: a runbook's card section templates are filled by
 * a small logic-less fill, so a runbook any person writes shapes the merge
 * card without code, and a template the fill cannot read makes the runbook
 * invalid when it is read, naming the tag.
 */
const asIs = (text: string) => text;
const fill = (text: string, data: unknown, partials: Record<string, string> = {}) =>
  fillSectionTemplate(
    parseSectionTemplate(text),
    data,
    asIs,
    new Map(Object.entries(partials).map(([name, body]) => [name, parseSectionTemplate(body)])),
  );

describe("the section fill", () => {
  it("draws values, lists, counts, comparisons and partials", () => {
    const data = {
      title: "Screen reader",
      pages: [
        { page: "Settings", result: "passed" },
        { page: "Sign in", result: "failed", note: "The button has no name" },
      ],
      cases: 2000,
    };
    expect(
      fill(
        "{{title}} · {{pages.length}} pages · {{cases}} cases\n{{#pages}}{{page}}: {{>result}}{{#note}} ({{note}}){{/note}}\n{{/pages}}{{^missing}}none missing{{/missing}}",
        data,
        {
          result:
            "{{#result=passed}}ok{{/result=passed}}{{^result=passed}}not ok{{/result=passed}}",
        },
      ),
    ).toBe(
      "Screen reader · 2 pages · 2,000 cases\nSettings: ok\nSign in: not ok (The button has no name)\nnone missing",
    );
    expect(fill("{{#tags}}[{{.}}]{{/tags}}{{^tags}}no tags{{/tags}}", { tags: [] })).toBe(
      "no tags",
    );
  });

  it("refuses a tag it cannot read, an unbalanced section, a missing partial and a loop", () => {
    expect(() => parseSectionTemplate("{{{raw}}}")).toThrow("is not a tag this fill reads");
    expect(() => parseSectionTemplate("{{name | upper}}")).toThrow("is not a tag this fill reads");
    expect(() => parseSectionTemplate("{{#pages}}{{page}}")).toThrow("{{#pages}} is never closed");
    expect(() => parseSectionTemplate("{{#a}}{{/b}}")).toThrow("{{/b}} closes nothing open");
    expect(() => parseSectionTemplate("{{title")).toThrow("An unclosed tag starts at");
    const uses = (name: string) => parseSectionTemplate(`{{>${name}}}`);
    expect(() => checkPartials([uses("count")], new Map())).toThrow(
      "{{>count}} names no partial file",
    );
    expect(() =>
      checkPartials(
        [uses("a")],
        new Map([
          ["a", uses("b")],
          ["b", uses("a")],
        ]),
      ),
    ).toThrow("The partial a draws itself");
  });
});
