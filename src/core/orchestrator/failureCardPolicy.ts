/**
 * The rules that keep one failure from rewriting the failure card on every
 * tick: the kind and seat identity that key the throttle, which kinds
 * escalate, the comparison that leaves remaining time out, and the delay one
 * kind on one model and account waits before the card may be rewritten.
 */
import type { CutOff } from "@shared/authFailure";
import type { ReplyRefused } from "@shared/customReplyRules";
import type { TurnFailureReason } from "@shared/diagnostics";
import { PLAIN_PROBLEM_FALLBACK, plainProblem, SIGN_IN_LINE } from "@shared/plainProblem";

/** How long one failure kind on one model and account waits before the card may be rewritten. */
export const FAILURE_CARD_THROTTLE_MS = 10 * 60_000;

/** The typed facts of a failed turn and the seat it ran on, for grouping and identity. */
export type FailureCardFacts = {
  /** The provider's own words, before the model name is put in front. */
  error?: string;
  /** Why the turn failed, from its own typed end. */
  reason?: TurnFailureReason;
  /** A typed cut-off on the account. */
  cutOff?: CutOff;
  /** The app refused the custom connection's reply by this rule. */
  replyRefused?: ReplyRefused;
  /** The turn's refusal words, when it counted as one. */
  refusal?: { words: string; ofConversation: boolean };
  /** The lane stopped retrying this refusal. */
  stuck?: boolean;
  /** The seat refused another turn after runaway turns. */
  runStop?: boolean;
  /** The model the failed turn ran on; another model is a new failure. */
  model?: { provider: string; id: string };
  /** The account the failed turn ran on; another account is a new failure. */
  account?: string;
};

export type FailureKind = {
  /** A stable key for this kind on its model and account. */
  key: string;
  /** The kind without its identity, so a stale stuck card can give way to a plain failure. */
  kind: string;
  /** News that shows at once, inside the throttle window. */
  escalate: boolean;
};

/** Whitespace collapsed and trimmed, so reflowed HTML or a trailing newline is the same card. */
function normalized(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** A provider or quota countdown's lead-in through its duration, including "and" lists and clocks. */
const REMAINING_TIME =
  /(\b(?:resets?|reset|tries again|try again|available again|retry|wait)\s+in\s+)(?:\d+(?:\.\d+)?\s*(?:days?|d|hours?|h|minutes?|mins?|m|seconds?|secs?|s)(?:\s*,?\s*(?:and\s+)?\d+(?:\.\d+)?\s*(?:days?|d|hours?|h|minutes?|mins?|m|seconds?|secs?|s))*|(?:\d{1,3}:)?\d{1,2}:\d{2}(?::\d{2})?)/gi;

/** The text compared between two failures: remaining time left out, whitespace collapsed. */
function comparisonText(text: string): string {
  return normalized(text.replace(REMAINING_TIME, "$1"));
}

/** Whether two failure cards are the same offer to the captain, ignoring only their remaining time. */
export function sameFailureCard(
  shown: { title: string; body: string; actions?: unknown },
  next: { title: string; body: string; actions?: unknown },
): boolean {
  return (
    comparisonText(shown.title) === comparisonText(next.title) &&
    comparisonText(shown.body) === comparisonText(next.body) &&
    JSON.stringify(shown.actions ?? []) === JSON.stringify(next.actions ?? [])
  );
}

function kindOf(facts: FailureCardFacts): { kind: string; escalate: boolean } {
  if (facts.stuck) return { kind: "stuck", escalate: true };
  if (facts.runStop) return { kind: "run-stop", escalate: true };
  if (facts.reason === "sign_in") return { kind: "sign-in", escalate: true };
  if (facts.replyRefused)
    return {
      kind: `reply-refused:${facts.replyRefused.rule}${facts.replyRefused.conversation ? ":conversation" : ""}`,
      escalate: false,
    };
  if (facts.refusal)
    return { kind: `refusal:${comparisonText(facts.refusal.words)}`, escalate: false };
  const line = plainProblem(facts.error, facts.cutOff ? { cutOff: facts.cutOff } : undefined);
  if (line === SIGN_IN_LINE) return { kind: "sign-in", escalate: true };
  if (line !== PLAIN_PROBLEM_FALLBACK) return { kind: `plain:${line}`, escalate: false };
  return { kind: `words:${comparisonText(facts.error ?? "")}`, escalate: false };
}

/** The failure kind and its model/account identity, for throttling and identical-card comparison. */
export function failureKindOf(facts: FailureCardFacts = {}): FailureKind {
  const { kind, escalate } = kindOf(facts);
  const identity = JSON.stringify([
    facts.model?.provider ?? "",
    facts.model?.id ?? "",
    facts.account ?? "",
  ]);
  return { key: `${kind}::${identity}`, kind, escalate };
}
