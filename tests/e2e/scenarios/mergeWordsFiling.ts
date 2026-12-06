import type { Scenario } from "../mockProvider";

/**
 * INF-9547's approved plan (question 1: wake): the captain types an ask in a
 * crewmate's merge card's field and presses Merge, and the first mate starts
 * the task they asked for, naming that card as its source. The scripted
 * first mate answers the turn whose newest input holds the words with one
 * spawn_crewmate whose origin is the card the spec read; it is a hermetic
 * replay of the host's part, not a claim that a live model chooses to file.
 */
export const MERGE_WORDS_ASK =
  "start another task to plan a more prominent entry point to the meter than what is implemented here";
export const MERGE_WORDS_TASK_TITLE = "Plan a more prominent entry point to the meter";

export function mergeWordsFiling(card: { id?: string }): Scenario {
  return () =>
    ({ isFirstmate, wantsStream, latestUserTail, hasToolResults }) => {
      if (!isFirstmate || !wantsStream || hasToolResults || !card.id) return undefined;
      if (!latestUserTail.includes(MERGE_WORDS_ASK)) return undefined;
      return {
        calls: [
          {
            name: "spawn_crewmate",
            args: {
              title: MERGE_WORDS_TASK_TITLE,
              goal: "A plan for a more prominent entry point to the meter is on a card.",
              user_words: MERGE_WORDS_ASK,
              origin: card.id,
              shape: { rigor_ask: "quick" },
            },
          },
        ],
      };
    };
}
