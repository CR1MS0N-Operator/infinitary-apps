import type { ChangePresentation } from "@shared/changePresentation";
import {
  FORMAL_VERIFICATION_METHODS,
  type FormalVerification,
  type FormalVerificationRule,
} from "@shared/formalVerification";
import { RISK_DIMENSIONS, type RiskDeclaration } from "@shared/risk";
import { describe, expect, it } from "vitest";
import { presentationCardBody, presentationMarkdown } from "./presentation";

/**
 * INF-8227's approved plan, from the captain's ask to make it obvious that
 * formal verification ran: the merge card and the pull request draw a story's
 * formal verification part, and its words may never claim more than the
 * declared method shows (the formal-verification skill, "The words for the
 * card").
 *
 * The rule, in one sentence: the merge card and the pull request description
 * say proved only when a rule in the story declares method proof, and never
 * say verified or guaranteed.
 *
 * A property test over generated stories with a fixed seed. The inputs are
 * shaped like real rules: sentences a crewmate writes about saved data,
 * amounts and orders of events, which never use a claim word themselves, so
 * any claim word on the card or the pull request is the app's own.
 */
const SEED = 20261201;
const CASES = 400;

/** mulberry32: a small deterministic generator, so a failing case replays from the seed. */
function generator(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const RULES = [
  "Loading a saved meter reading gives back exactly the reading that was saved, unit included.",
  "The parts of a split bill always sum to the total, to the cent.",
  "An order is never shipped before it is paid, across retries and restarts.",
  "Only the owner of a document can delete it, whatever path the request takes.",
  "Sorting the task list gives the same order whatever order the tasks arrive in.",
  "Every message the server sends has a version the client can read.",
];
const BREAKS = [
  "Dropping the unit on save failed 37 of 2,000 cases, then the code was restored.",
  "Rounding each part down failed on a bill of 10.01 split three ways.",
  "Moving the ship step before the payment check failed on the second order.",
  "Skipping the owner check let a viewer delete in the first case tried.",
];
const UNCHECKED = [
  "Readings saved by an earlier version of the meter.",
  "Bills in currencies with three decimal places.",
  "More than three restarts in a row.",
  "Requests that arrive over the old interface.",
];
const BOUNDS = ["3 actors and 2 restarts", "lists of up to 6 items", "2 clicks and a restart"];

function pick<T>(next: () => number, items: readonly T[]): T {
  return items[Math.floor(next() * items.length)] as T;
}

function rule(next: () => number): FormalVerificationRule {
  const method = pick(next, FORMAL_VERIFICATION_METHODS);
  const words = {
    rule: pick(next, RULES),
    breakCheck: pick(next, BREAKS),
    unchecked: pick(next, UNCHECKED),
  };
  if (method === "property")
    return {
      ...words,
      method,
      cases: 1 + Math.floor(next() * 100_000),
      seed: String(Math.floor(next() * 1e9)),
    };
  if (method === "bounded") return { ...words, method, bound: pick(next, BOUNDS) };
  return { ...words, method };
}

function part(next: () => number): FormalVerification {
  if (next() < 0.2) return { noRule: "This change only renames a label, so no rule must hold." };
  return { rules: Array.from({ length: 1 + Math.floor(next() * 6) }, () => rule(next)) };
}

const HEAD = "c40687d8d4f738056e62db6ab98b90f7f7d17497";
function story(formalVerification: FormalVerification): ChangePresentation {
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
    formalVerification,
    verification: ["Ran the meter's unit tests three times."],
    risk: Object.fromEntries(
      RISK_DIMENSIONS.map((dimension) => [dimension, { level: "low", why: "Storage only" }]),
    ) as RiskDeclaration,
    requiredActions: [],
    unfinished: [],
    projectText: "",
    pictures: [],
    assets: [],
  } as ChangePresentation;
}

describe("a story's formal verification part on the card and the pull request", () => {
  it("says proved only for a declared proof, and never verified or guaranteed", () => {
    const next = generator(SEED);
    let proofs = 0;
    for (let index = 0; index < CASES; index++) {
      const generated = part(next);
      const declaresProof = (generated.rules ?? []).some((each) => each.method === "proof");
      if (declaresProof) proofs++;
      const shown = story(generated);
      for (const [where, text] of [
        ["card", presentationCardBody(shown)],
        ["pull request", presentationMarkdown(shown, new Map(), "passed")],
      ] as const) {
        const context = `case ${index} (seed ${SEED}) on the ${where}: ${JSON.stringify(generated)}`;
        expect(/\bproved\b/i.test(text), context).toBe(declaresProof);
        expect(/\b(verified|guaranteed)\b/i.test(text), context).toBe(false);
      }
    }
    // The generated cases reach both sides of the rule.
    expect(proofs).toBeGreaterThan(0);
    expect(proofs).toBeLessThan(CASES);
  });

  it("draws a labeled block first under Checked and a no-rule line under How it was checked", () => {
    const withRule = story({
      rules: [
        {
          rule: RULES[0] as string,
          method: "property",
          cases: 2000,
          seed: "20261201",
          breakCheck: BREAKS[0] as string,
          unchecked: UNCHECKED[0] as string,
        },
      ],
    });
    // A recorded live validation run, so the block's place above its table is seen.
    withRule.liveValidation = {
      label: "Passed live",
      reason: "The meter loaded every saved reading whole.",
      revision: 1,
      live: 1,
      total: 1,
      rows: [
        {
          id: "load-back",
          action: "Save a reading in liters and load it back",
          result: "Passed live",
          reason: "It loaded back as 4.2 liters.",
          evidence: [],
        },
      ],
    };
    const card = presentationCardBody(withRule);
    const block = card.indexOf("data-formal-verification");
    expect(block).toBeGreaterThan(card.indexOf("Checked"));
    expect(block).toBeLessThan(card.indexOf("data-live-validation"));
    expect(block).toBeLessThan(card.indexOf("Meter unit tests"));
    expect(card).toContain("Tried 2,000 generated cases · seed 20261201 · not a proof");
    const markdown = presentationMarkdown(withRule, new Map(), "passed");
    expect(markdown).toContain("**Formal verification** · 1 rule checked by machine");
    expect(markdown.indexOf("**Formal verification**")).toBeLessThan(
      markdown.indexOf("Live validation"),
    );
    expect(markdown).toContain("  - Tried 2,000 generated cases · seed 20261201 · not a proof");
    // The facts after the block start a list of their own, keeping their task boxes.
    expect(markdown).toMatch(/\* Loading a saved meter reading[\s\S]*\n\n- \[x\] Meter unit tests/);

    const noRule = story({ noRule: "This change only renames a label." });
    for (const text of [
      presentationCardBody(noRule),
      presentationMarkdown(noRule, new Map(), "passed"),
    ]) {
      expect(text).not.toContain("data-formal-verification");
      // The pull request escapes Markdown punctuation; the words are the same.
      expect(text.replaceAll("\\", "")).toContain(
        "Formal verification: no rule. This change only renames a label.",
      );
    }
  });
});
