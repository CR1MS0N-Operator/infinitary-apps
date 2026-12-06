/**
 * Formal verification (bounded check, INF-9684 part 3 / #597):
 * Rule: "After the captain declines a card or makes a choice whose answers
 * name the question, a card with the same question name and options from the
 * same task or review chain is shown only with asks_again naming the newest
 * such card."
 * Conditions: a non-Decline choice settles only a question named in its
 * answers; an author's own declining choice (`declines: true`) and any put-off
 * (`until`) do not settle it (`docs/card-threads.md`, "A question already
 * answered").
 *
 * Part 1 exhaustively checks every sequence of 1 to 4 closed cards across all
 * 7 closing outcomes (2,800 sequences, ~16,400 asks_again probes) against the
 * real `answeredQuestionRefusal`.
 * Part 2 exhaustively checks every 1- and 2-step sequence across all 3 actors
 * in a builder + two-review chain (builder, review-1, review-2) plus an
 * unrelated builder's review on the real `CardService` + `TaskService` +
 * `CardStore`.
 */
import { DECLINE_ACTION_ID, DECLINE_LABEL } from "@shared/cardLeave";
import { type Card, type PastCard, withAnythingElse } from "@shared/cards";
import { describe, expect, it } from "vitest";
import { setup } from "../../../tests/helpers/cardServiceHarness";
import { seedTask } from "../tasks/seedTask";
import { ANSWERED_QUESTION_WORDS, answeredQuestionRefusal } from "./answeredQuestion";

const QUESTION = "launch-checklist";
const BODY = `<p>Which checklist should the launch use?</p><fieldset><legend>Checklist</legend><label><input type="radio" name="${QUESTION}" value="full"> Full</label><label><input type="radio" name="${QUESTION}" value="short"> Short</label></fieldset>`;
const ANSWERS = [{ name: QUESTION, values: ["full"], labels: ["Full"], changed: true }];
const TYPED_WORDS = "Settled in INF-9001";

type CloseKind =
  | "choose-answered"
  | "choose-unanswered"
  | "decline-plain"
  | "decline-words"
  | "author-decline"
  | "put-off"
  | "withdraw";

const ALL_CLOSES: readonly CloseKind[] = [
  "choose-answered",
  "choose-unanswered",
  "decline-plain",
  "decline-words",
  "author-decline",
  "put-off",
  "withdraw",
];

/** Independent rule oracle: only captain choices answering the question and captain Declines settle it. */
function isSettling(kind: CloseKind): boolean {
  return kind === "choose-answered" || kind === "decline-plain" || kind === "decline-words";
}

function newestSettling(steps: readonly { id: string; kind: CloseKind }[]) {
  for (let i = steps.length - 1; i >= 0; i -= 1) {
    const step = steps[i];
    if (step && isSettling(step.kind)) return step;
  }
  return undefined;
}

function pastCardOf(id: string, kind: CloseKind, at: number): PastCard {
  const actions = [
    { id: "send", label: "Send", default: true },
    { id: "not-now", label: "Not now", declines: true as const },
    { id: "later", label: "Not until I ask", until: { kind: "word" as const } },
  ];
  const base = {
    id,
    taskId: "task-1",
    author: "crewmate" as const,
    meta: "m",
    title: `Card ${id}`,
    body: BODY,
    actions,
    messages: [],
  };
  switch (kind) {
    case "choose-answered":
      return {
        ...base,
        answers: ANSWERS,
        ending: { how: "chose", by: "captain", at, actionId: "send", label: "Send" },
      };
    case "choose-unanswered":
      return {
        ...base,
        answers: [],
        ending: { how: "chose", by: "captain", at, actionId: "send", label: "Send" },
      };
    case "decline-plain":
      return {
        ...base,
        answers: [],
        ending: {
          how: "chose",
          by: "captain",
          at,
          actionId: DECLINE_ACTION_ID,
          label: DECLINE_LABEL,
        },
      };
    case "decline-words":
      return {
        ...base,
        answers: withAnythingElse([], TYPED_WORDS),
        ending: {
          how: "chose",
          by: "captain",
          at,
          actionId: DECLINE_ACTION_ID,
          label: DECLINE_LABEL,
        },
      };
    case "author-decline":
      return {
        ...base,
        answers: ANSWERS,
        ending: { how: "chose", by: "captain", at, actionId: "not-now", label: "Not now" },
      };
    case "put-off":
      return {
        ...base,
        answers: ANSWERS,
        ending: { how: "chose", by: "captain", at, actionId: "later", label: "Not until I ask" },
      };
    case "withdraw":
      return {
        ...base,
        answers: [],
        ending: { how: "author-withdrawal", by: "crewmate", at },
      };
  }
}

function* sequencesOf<T>(alphabet: readonly T[], maxLen: number): Generator<T[]> {
  for (let len = 1; len <= maxLen; len += 1) {
    const current: T[] = new Array(len);
    function* build(pos: number): Generator<T[]> {
      if (pos === len) {
        yield [...current];
        return;
      }
      for (const item of alphabet) {
        current[pos] = item;
        yield* build(pos + 1);
      }
    }
    yield* build(0);
  }
}

describe("formal verification: bounded check on repeat-question settlement", () => {
  it("exhaustive over every 1..4-step sequence of all 7 closing outcomes on answeredQuestionRefusal", () => {
    let sequences = 0;
    let checks = 0;
    for (const seq of sequencesOf(ALL_CLOSES, 4)) {
      sequences += 1;
      const steps = seq.map((kind, index) => ({ id: `card-${index}`, kind }));
      const past = steps.map((step, index) => pastCardOf(step.id, step.kind, (index + 1) * 1000));
      const expected = newestSettling(steps);
      const asksAgainCandidates: (string | undefined)[] = [
        undefined,
        ...steps.map((step) => step.id),
        "card-unknown",
      ];
      for (const asksAgain of asksAgainCandidates) {
        checks += 1;
        const refusal = answeredQuestionRefusal(
          BODY,
          () => past,
          asksAgain ? { asksAgain } : {},
          (_card, words) => words,
        );
        const shouldAllow = expected === undefined || asksAgain === expected.id;
        if (shouldAllow) {
          expect(refusal).toBeUndefined();
        } else {
          expect(refusal).toContain(`card "${expected.id}"`);
          expect(refusal).toContain(`asks_again {card: "${expected.id}", why}`);
          if (expected.kind === "decline-plain" || expected.kind === "decline-words") {
            expect(refusal).toContain("declined every choice");
            if (expected.kind === "decline-words")
              expect(refusal).toContain(`Their words: "${TYPED_WORDS}"`);
            else expect(refusal).not.toContain("Their words:");
          } else {
            expect(refusal).toContain(ANSWERED_QUESTION_WORDS);
          }
        }
      }
    }
    expect(sequences).toBe(2800);
    expect(checks).toBeGreaterThan(15000);
  });

  it("exhaustive over every 1..2-step sequence across a builder and two reviews on real CardService", () => {
    const chainCloses = ["choose-answered", "decline-words", "author-decline", "put-off"] as const;
    const actors = ["builder", "review-1", "review-2"] as const;
    type Step = { actor: (typeof actors)[number]; kind: (typeof chainCloses)[number] };
    const stepAlphabet: Step[] = actors.flatMap((actor) =>
      chainCloses.map((kind) => ({ actor, kind })),
    );

    const clock = { now: 1000 };
    const { tasks, make } = setup(undefined, () => clock.now);
    const cards = make();
    let seqIndex = 0;

    for (const seq of sequencesOf(stepAlphabet, 2)) {
      seqIndex += 1;
      const prefix = `s${seqIndex}`;
      const builderId = `${prefix}-builder`;
      const review1Id = `${prefix}-r1`;
      const review2Id = `${prefix}-r2`;
      const otherBuilderId = `${prefix}-other-b`;
      const otherReviewId = `${prefix}-other-r`;
      const actorTask = (actor: Step["actor"]) =>
        actor === "builder" ? builderId : actor === "review-1" ? review1Id : review2Id;

      seedTask(tasks, { id: builderId, title: "Builder", status: "idle" });
      seedTask(tasks, { id: otherBuilderId, title: "Other", status: "idle" });
      for (const [id, parentId] of [
        [review1Id, builderId],
        [review2Id, builderId],
        [otherReviewId, otherBuilderId],
      ] as const) {
        seedTask(tasks, {
          id,
          title: "Review",
          status: "idle",
          parentId,
          shape: { kind: "review", kind_source: "host:review", basis: parentId },
        });
      }

      const history: { id: string; kind: CloseKind }[] = [];
      for (let i = 0; i < seq.length; i += 1) {
        const step = seq[i] as Step;
        clock.now += 1000;
        const prior = newestSettling(history);
        const cardActions =
          step.kind === "decline-words"
            ? [
                { id: "send", label: "Send", default: true },
                { id: "skip", label: "Skip" },
              ]
            : [
                { id: "send", label: "Send", default: true },
                { id: "not-now", label: "Not now", declines: true as const },
                { id: "later", label: "Not until I ask", until: { kind: "word" as const } },
              ];
        const cardId = cards.emitCrewmateCard(
          actorTask(step.actor),
          {
            id: `step-${i}`,
            title: `Step ${i}`,
            body: BODY,
            actions: cardActions,
            ...(prior ? { asksAgain: { card: prior.id, why: "Facts changed." } } : {}),
          },
          "m",
        );
        const shown = cards.shown(cardId) as Card;
        if (step.kind === "choose-answered") cards.resolve(shown, "send", "send", ANSWERS);
        else if (step.kind === "decline-words")
          cards.resolve(
            shown,
            DECLINE_ACTION_ID,
            DECLINE_ACTION_ID,
            withAnythingElse([], TYPED_WORDS),
          );
        else if (step.kind === "author-decline")
          cards.resolve(shown, "not-now", "not-now", ANSWERS);
        else cards.resolve(shown, "later", "later", ANSWERS);
        history.push({ id: cardId, kind: step.kind });
      }

      const expected = newestSettling(history);
      clock.now += 1000;

      // Every actor in the chain must obey the rule; an unrelated builder's review is never blocked.
      for (const nextActor of actors) {
        const probeInput = {
          id: `probe-${nextActor}`,
          title: "Probe",
          body: BODY,
          actions: [
            { id: "send", label: "Send", default: true },
            { id: "skip", label: "Skip" },
          ],
        };
        if (expected === undefined) {
          const emitted = cards.emitCrewmateCard(actorTask(nextActor), probeInput, "m");
          expect(cards.get(emitted)).toBeDefined();
          cards.close(emitted, { kind: "crewmate", taskId: actorTask(nextActor) });
        } else {
          expect(() => cards.emitCrewmateCard(actorTask(nextActor), probeInput, "m")).toThrow(
            expected.id,
          );
          for (const earlier of history) {
            if (earlier.id === expected.id) continue;
            expect(() =>
              cards.emitCrewmateCard(
                actorTask(nextActor),
                { ...probeInput, asksAgain: { card: earlier.id, why: "Old card" } },
                "m",
              ),
            ).toThrow(expected.id);
          }
          const emitted = cards.emitCrewmateCard(
            actorTask(nextActor),
            { ...probeInput, asksAgain: { card: expected.id, why: "Facts changed." } },
            "m",
          );
          expect(cards.get(emitted)).toBeDefined();
          cards.close(emitted, { kind: "crewmate", taskId: actorTask(nextActor) });
        }
      }

      const unrelated = cards.emitCrewmateCard(
        otherReviewId,
        {
          id: "unrelated",
          title: "Unrelated",
          body: BODY,
          actions: [
            { id: "send", label: "Send", default: true },
            { id: "skip", label: "Skip" },
          ],
        },
        "m",
      );
      expect(cards.get(unrelated)).toBeDefined();
    }
    expect(seqIndex).toBe(156);
  });
});
