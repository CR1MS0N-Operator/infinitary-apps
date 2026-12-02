import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ChangePresentation } from "@shared/changePresentation";
import { RISK_DIMENSIONS, type RiskDeclaration } from "@shared/risk";
import { runbookManifestSchema } from "@shared/runbooks";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { pickFrom, seededRandom } from "../../../tests/helpers/seededRandom";
import { presentationCardBody, presentationMarkdown } from "../forge/presentation";
import { filledSections } from "../orchestrator/storySections";
import { openInMemoryDatabase } from "../storage/db";
import { SettingsStore } from "../storage/settingsStore";
import { readCardSections } from "./cardSections";
import { Runbooks } from "./runbooks";

/**
 * The Formal verification runbook's own card section files
 * (resources/runbooks/formal-verification/sections), which INF-8259's
 * approved plan moved out of app code: the merge card and the pull request
 * draw the block the captain approved in INF-8227, and its words never claim
 * more than the declared method shows (the formal-verification skill, "The
 * words for the card").
 *
 * The rule, in one sentence: the card and the pull request say proved only
 * when a rule declares method proof, and never say verified or guaranteed.
 * A property test over generated rules with a fixed seed; the rules' own
 * words never use a claim word, so any claim word is the templates'.
 */
const ROOT = join(process.cwd(), "resources/runbooks/formal-verification");
const SECTIONS = readCardSections(
  ROOT,
  runbookManifestSchema.parse(JSON.parse(readFileSync(join(ROOT, "runbook.json"), "utf8"))),
);
const lookup = (id: string) => {
  const found = SECTIONS.find((section) => section.declaration.id === id);
  return found ? { ...found, rank: 0 } : undefined;
};
const SEED = 20261201;
const CASES = 400;

const RULES = [
  "Loading a saved meter reading gives back exactly the reading that was saved, unit included.",
  "The parts of a split bill always sum to the total, to the cent.",
  "An order is never shipped before it is paid, across retries and restarts.",
  "Only the owner of a document can delete it, whatever path the request takes.",
];
const BREAKS = [
  "Dropping the unit on save failed 37 of 2,000 cases, then the code was restored.",
  "Rounding each part down failed on a bill of 10.01 split three ways.",
  "Moving the ship step before the payment check failed on the second order.",
];
const UNCHECKED = [
  "Readings saved by an earlier version of the meter.",
  "Bills in currencies with three decimal places.",
  "More than three restarts in a row.",
];
const BOUNDS = ["3 actors and 2 restarts", "lists of up to 6 items", "2 clicks and a restart"];

type Rule = Record<string, string | number> & { method: string };

function rule(next: () => number): Rule {
  const method = pickFrom(next, ["property", "bounded", "proof"]);
  const words = {
    rule: pickFrom(next, RULES),
    breakCheck: pickFrom(next, BREAKS),
    unchecked: pickFrom(next, UNCHECKED),
  };
  if (method === "property")
    return {
      ...words,
      method,
      cases: 1 + Math.floor(next() * 100_000),
      seed: String(Math.floor(next() * 1e9)),
    };
  if (method === "bounded") return { ...words, method, bound: pickFrom(next, BOUNDS) };
  return { ...words, method };
}

const HEAD = "c40687d8d4f738056e62db6ab98b90f7f7d17497";
function story(section: Parameters<typeof filledSections>[0][number]): ChangePresentation {
  return {
    version: 2,
    taskId: "inf-8227",
    revision: 1,
    title: "fix: saved meter readings load back whole",
    base: HEAD,
    head: HEAD,
    destination: {
      host: "github.com",
      projectId: 1,
      fullName: "infinitary-labs/meterlab",
      visibility: "public",
    },
    why: ["A saved meter reading came back without its unit."],
    whatChanged: ["A saved reading loads back whole."],
    before: ["A reading saved in liters loaded back as a bare number."],
    after: ["It loads back in liters."],
    views: [],
    noPicture: "Nothing on screen changed: a reading loads back whole.",
    checked: [{ check: "Meter unit tests", result: "12 of 12 passed three runs in a row." }],
    cardSections: filledSections([section], lookup),
    verification: ["Ran the meter's unit tests three times."],
    risk: Object.fromEntries(
      RISK_DIMENSIONS.map((dimension) => [dimension, { level: "low", why: "Storage only" }]),
    ) as RiskDeclaration,
    requiredActions: [],
    unfinished: [],
    projectText: "",
    pictures: [],
    assets: [],
  };
}

const TWO_RULES: { rules: Rule[] } = {
  rules: [
    {
      rule: RULES[0] as string,
      method: "property",
      cases: 2000,
      seed: "20261201",
      breakCheck: BREAKS[0] as string,
      unchecked: UNCHECKED[0] as string,
    },
    {
      rule: RULES[1] as string,
      method: "bounded",
      bound: "lists of up to 6 items",
      breakCheck: BREAKS[1] as string,
      unchecked: UNCHECKED[1] as string,
    },
  ],
};

describe("the Formal verification runbook's card sections", () => {
  it("say proved only for a declared proof, and never verified or guaranteed", () => {
    const next = seededRandom(SEED);
    let proofs = 0;
    for (let index = 0; index < CASES; index++) {
      const rules = Array.from({ length: 1 + Math.floor(next() * 6) }, () => rule(next));
      const declaresProof = rules.some((each) => each.method === "proof");
      if (declaresProof) proofs++;
      const shown = story({ id: "formal-verification", data: { rules } });
      const rest = shown.cardSections?.[0]?.foot?.rest ?? "";
      for (const [where, text] of [
        ["card", presentationCardBody(shown)],
        ["pull request", presentationMarkdown(shown, new Map(), "passed")],
        ["foot", rest],
      ] as const) {
        const context = `case ${index} (seed ${SEED}) on the ${where}: ${JSON.stringify(rules)}`;
        expect(/\bproved\b/i.test(text), context).toBe(declaresProof);
        expect(/\b(verified|guaranteed)\b/i.test(text), context).toBe(false);
      }
    }
    expect(proofs).toBeGreaterThan(0);
    expect(proofs).toBeLessThan(CASES);
  });

  it("draw the approved block first under Checked, in the words INF-8227 published", () => {
    const shown = story({ id: "formal-verification", data: TWO_RULES });
    // Copied from INF-8233's published pull request description, before the block moved to the runbook.
    expect(presentationMarkdown(shown, new Map(), "passed")).toContain(`## Checked

**Formal verification** · 2 rules checked by machine

* Loading a saved meter reading gives back exactly the reading that was saved, unit included\\.
  - Tried 2,000 generated cases · seed 20261201 · not a proof
  - Break check: Dropping the unit on save failed 37 of 2,000 cases, then the code was restored\\.
  - Not checked: Readings saved by an earlier version of the meter\\.
* The parts of a split bill always sum to the total, to the cent\\.
  - Checked every case up to lists of up to 6 items · not a proof
  - Break check: Rounding each part down failed on a bill of 10\\.01 split three ways\\.
  - Not checked: Bills in currencies with three decimal places\\.

- [x] Meter unit tests: 12 of 12 passed three runs in a row\\.`);
    const card = presentationCardBody(shown);
    const block = card.indexOf("data-formal-verification");
    expect(block).toBeGreaterThan(card.indexOf("<h3>Checked</h3>"));
    expect(block).toBeLessThan(card.indexOf("Meter unit tests"));
    expect(card).toContain(
      '<strong style="font-size:14px;color:var(--fg-1)">Formal verification</strong> <span style="color:var(--fg-2)">2 rules checked by machine</span>',
    );
    expect(card).toContain("Tried 2,000 generated cases · seed 20261201 · not a proof");
    expect(card).toContain("Checked every case up to lists of up to 6 items · not a proof");
  });

  it("put the no-rule line first under How it was checked", () => {
    const shown = story({
      id: "formal-verification-none",
      data: { reason: "This change only renames a label, so no rule must hold in every case." },
    });
    expect(
      presentationMarkdown(shown, new Map(), "passed"),
    ).toContain(`<summary>How it was checked</summary>

Formal verification: no rule\\. This change only renames a label, so no rule must hold in every case\\.

Ran the meter's unit tests three times\\.`);
    const card = presentationCardBody(shown);
    expect(card).not.toContain("data-formal-verification");
    expect(card).toContain(
      "<p>Formal verification: no rule. This change only renames a label, so no rule must hold in every case.</p>",
    );
  });

  it("count the rules on the foot in each language the runbook words", () => {
    const [one] = filledSections(
      [{ id: "formal-verification", data: { rules: [TWO_RULES.rules[0] as Rule] } }],
      lookup,
    );
    const [two] = filledSections([{ id: "formal-verification", data: TWO_RULES }], lookup);
    expect(one?.foot?.label.en).toBe("Formal verification");
    expect(one?.foot?.label.de).toBe("Formale Verifikation");
    expect(one?.foot?.value.en).toBe("1 rule");
    expect(two?.foot?.value.en).toBe("2 rules");
    expect(one?.foot?.value.de).toBe("1 Regel");
    expect(Object.keys(one?.foot?.value ?? {}).sort()).toEqual(
      ["ar", "de", "en", "es", "fr", "ja", "ko", "pt-BR", "zh-Hans", "zh-Hant"].sort(),
    );
  });

  it("refuse a rule whose numbers do not fit its method, naming where", () => {
    const words = {
      rule: RULES[1] as string,
      breakCheck: BREAKS[1] as string,
      unchecked: UNCHECKED[1] as string,
    };
    for (const [rules, path] of [
      [[{ ...words, method: "property", cases: 2000 }], "rules.0"],
      [[{ ...words, method: "proof", cases: 2000, seed: "1" }], "rules.0"],
      [[{ ...words, method: "bounded" }], "rules.0"],
      [Array.from({ length: 7 }, () => ({ ...words, method: "proof" })), "rules"],
    ] satisfies [Rule[], string][]) {
      expect(() =>
        filledSections([{ id: "formal-verification", data: { rules } }], lookup),
      ).toThrow(
        `the Formal verification section's data does not match sections/rules.schema.json: at ${path}`,
      );
    }
  });

  // INF-8259's done-when: a person's copy of this runbook with an edited card
  // template draws the edited block on the next story, with no app change.
  it("draw a person's copy with its own edited card template once the copy is on", () => {
    const settings = new SettingsStore(openInMemoryDatabase());
    const personal = scratchDir("inf-formal-verification-copy-");
    const books = new Runbooks(
      join(process.cwd(), "resources/runbooks"),
      settings,
      () => [],
      personal,
    );
    books.copy("formal-verification", "my-formal-verification", "My formal verification");
    const copied = join(personal, "my-formal-verification", "sections/rules.card.html");
    writeFileSync(
      copied,
      "<section data-my-checks><h4>{{title}}</h4>{{#rules}}<p>{{rule}} ({{>strength}})</p>{{/rules}}</section>\n",
    );
    books.set("my-formal-verification", true);
    const lookupCopy = (id: string) => books.cardSection(id);
    const [section] = filledSections(
      [{ id: "formal-verification", data: { rules: [TWO_RULES.rules[0] as Rule] } }],
      lookupCopy,
    );
    expect(section?.card).toBe(
      "<section data-my-checks><h4>Formal verification</h4><p>Loading a saved meter reading gives back exactly the reading that was saved, unit included. (Tried 2,000 generated cases · seed 20261201 · not a proof)</p></section>",
    );
    // The pull request template the copy left alone still draws the approved words.
    expect(section?.markdown).toContain("**Formal verification** · 1 rule checked by machine");
  });
});
