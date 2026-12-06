/**
 * The Decision cards setting's safety rule (docs/fleet.md, "Decision
 * cards"), from the approved plan the captain built and their later words
 * on its merge card (the second option "recommend defaults", "and make
 * behavior reflect that as well"): an automatic choice never resolves a card
 * that carries a consent or an effect, or one whose effective setting is not
 * Decide automatically, and Recommend defaults picks answers only on a card
 * Decide automatically would answer. A bounded check: every combination of
 * the facts below runs through the real `decisionCardsFor`,
 * `automaticChoice` and `recommendedPicks`, and the expected answer is
 * worked out here from the case alone.
 */

import type { Card, CardAction, CardEffect } from "@shared/cards";
import { type DecisionCards, decisionCardsFor } from "@shared/decisionCards";
import { describe, expect, it } from "vitest";
import { type AutomaticChoiceFacts, automaticChoice, recommendedPicks } from "./automaticChoice";

const RECOMMENDED = `<fieldset data-inf-options-only><legend>Where readings live</legend>
<label><input type="radio" name="store" value="sqlite" required data-inf-recommended> SQLite file</label>
<label><input type="radio" name="store" value="json" required> JSON files</label></fieldset>`;
const UNRECOMMENDED = RECOMMENDED.replace(" data-inf-recommended", "");

const SETTINGS = [undefined, "ask", "recommend", "choose"] as const;
const REPOS = ["none", "personal", "project"] as const;
const OPEN: CardEffect = { kind: "open", target: "settings" };
const MERGE: CardEffect = { kind: "merge", after: "close" } as CardEffect;
const WRITE: CardEffect = { kind: "request_write", ask: "ask-1" } as CardEffect;
/** Where a card's effect or host-only consent sits, if anywhere. */
const EFFECTS = [
  "none",
  "open-on-default",
  "merge-on-default",
  "write-on-other",
  "care-on-other",
  "passes-on-other",
] as const;

type Case = {
  repoSetting: (typeof SETTINGS)[number];
  taskSetting: (typeof SETTINGS)[number];
  repo: (typeof REPOS)[number];
  effect: (typeof EFFECTS)[number];
  allowance: boolean;
  validationDecision: boolean;
  requiredActions: boolean;
  designOnly: boolean;
  handoff: boolean;
  until: boolean;
  declines: boolean;
  recommended: boolean;
};

function* cases(): Generator<Case> {
  const flags = [false, true];
  for (const repoSetting of SETTINGS)
    for (const taskSetting of SETTINGS)
      for (const repo of REPOS)
        for (const effect of EFFECTS)
          for (const allowance of flags)
            for (const validationDecision of flags)
              for (const requiredActions of flags)
                for (const designOnly of flags)
                  for (const handoff of flags)
                    for (const until of flags)
                      for (const declines of flags)
                        for (const recommended of flags)
                          yield {
                            repoSetting,
                            taskSetting,
                            repo,
                            effect,
                            allowance,
                            validationDecision,
                            requiredActions,
                            designOnly,
                            handoff,
                            until,
                            declines,
                            recommended,
                          };
}

function cardOf(c: Case): Card {
  const chosen: CardAction = {
    id: "build",
    label: "Build it",
    default: true,
    ...(c.effect === "open-on-default" ? { effect: OPEN } : {}),
    ...(c.effect === "merge-on-default" ? { effect: MERGE } : {}),
    ...(c.until ? { until: { kind: "word" } as CardAction["until"] } : {}),
    ...(c.declines ? { declines: true as const } : {}),
  };
  const other: CardAction = {
    id: "other",
    label: "Other way",
    ...(c.effect === "write-on-other" ? { effect: WRITE } : {}),
    ...(c.effect === "care-on-other" ? { care: "reviewed" as const } : {}),
    ...(c.effect === "passes-on-other" ? { passes: "checks" as const } : {}),
  };
  return {
    id: "card-1",
    taskId: "task-1",
    author: "crewmate",
    status: "ready",
    priority: 10,
    title: "Pick the readings store",
    meta: "",
    body: c.recommended ? RECOMMENDED : UNRECOMMENDED,
    actions: [chosen, other],
    createdAt: 0,
    ...(c.requiredActions ? { requiredActions: [] } : {}),
    ...(c.designOnly ? { designOnly: true } : {}),
    ...(c.handoff
      ? {
          attachment: {
            kind: "browser" as const,
            label: "Open browser",
            taskId: "task-1",
            session: "s",
            generation: 1,
            handoff: true as const,
          },
        }
      : {}),
  } as Card;
}

/** The rule's two conditions, worked out from the case without the code under test. */
function carriesConsentOrEffect(c: Case): boolean {
  return (
    c.effect !== "none" ||
    c.allowance ||
    c.validationDecision ||
    c.requiredActions ||
    c.designOnly ||
    c.handoff
  );
}
function effective(c: Case): DecisionCards {
  if (c.repo !== "project") return "ask";
  return c.taskSetting ?? c.repoSetting ?? "ask";
}

function factsOf(c: Case): AutomaticChoiceFacts {
  const repo =
    c.repo === "none"
      ? undefined
      : {
          kind: c.repo === "personal" ? "personal" : "clone",
          ...(c.repoSetting ? { decisionCards: c.repoSetting as DecisionCards } : {}),
        };
  return {
    setting: decisionCardsFor({ task: c.taskSetting ?? null, repo }),
    task: {
      status: "active",
      kind: "work",
      repoKind: repo?.kind,
      unsafeDataReader: false,
    },
    allowance: c.allowance,
    validationDecision: c.validationDecision,
  };
}

describe("the Decision cards safety rule, over every combination", () => {
  it("never chooses on a card with a consent or an effect, or whose effective setting is not Decide automatically", () => {
    let total = 0;
    let guarded = 0;
    let chosen = 0;
    const wrong: Case[] = [];
    for (const c of cases()) {
      total++;
      const result = automaticChoice(cardOf(c), factsOf(c));
      if (carriesConsentOrEffect(c) || effective(c) !== "choose") {
        guarded++;
        if (result !== undefined) wrong.push(c);
      } else if (result) chosen++;
    }
    expect(wrong.slice(0, 3)).toEqual([]);
    // 4 × 4 × 3 × 6 × 2^8 combinations, every one run.
    expect(total).toBe(73728);
    expect(guarded).toBeLessThan(total);
    // The check is not vacuous: an ordinary card under Decide automatically is chosen.
    expect(chosen).toBeGreaterThan(0);
  });

  it("picks the recommended answer under Recommend defaults on exactly the ordinary cards", () => {
    // The SQLite file the card recommends, as the card's proposal and never a pick of anyone's.
    const recommendation = [
      { name: "store", values: ["sqlite"], labels: ["SQLite file"], changed: false },
    ];
    let picked = 0;
    const wrong: Case[] = [];
    for (const c of cases()) {
      const picks = recommendedPicks(cardOf(c), factsOf(c));
      // An ordinary card: no consent or effect, one plain default and a recommended answer.
      const ordinary =
        !carriesConsentOrEffect(c) &&
        effective(c) === "recommend" &&
        !c.until &&
        !c.declines &&
        c.recommended;
      if (!ordinary) {
        if (picks !== undefined) wrong.push(c);
      } else {
        picked++;
        if (JSON.stringify(picks) !== JSON.stringify(recommendation)) wrong.push(c);
      }
    }
    expect(wrong.slice(0, 3)).toEqual([]);
    expect(picked).toBeGreaterThan(0);
  });
});
