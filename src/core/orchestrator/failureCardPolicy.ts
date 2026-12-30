/**
 * The rules that keep one failure from rewriting the failure card on every
 * tick: the failure classes that key the throttle, which class changes
 * escalate, the comparison that treats an identical raise as no write, and
 * the quota countdown rounding that makes a countdown stable between ticks.
 */

/** How long a failure of one class waits before the card may be rewritten for it. */
export const FAILURE_CARD_THROTTLE_MS = 10 * 60_000;

/** The classes a failed turn's words are grouped under for throttling. */
export type FailureClass =
  | "quota-countdown"
  | "allowance"
  | "rate-limit"
  | "protocol"
  | "server"
  | "refused-400"
  | "refused-stuck"
  | "deprecated"
  | "pictures"
  | "timeout"
  | "sign-in"
  | "no-healthy-model"
  | "run-stop"
  | "summary"
  | "other";

/**
 * Classes whose arrival is itself news: the card must show them at once even
 * while another class was written inside the throttle window.
 */
const ESCALATIONS: ReadonlySet<FailureClass> = new Set([
  "refused-stuck",
  "sign-in",
  "no-healthy-model",
  "run-stop",
]);

/** Where a class stands in the failure order: stuck/refused > sign-in > plain failure. */
export function failureRank(key: FailureClass): number {
  if (key === "refused-stuck" || key === "no-healthy-model" || key === "run-stop") return 3;
  if (key === "sign-in") return 2;
  return 1;
}

export function isEscalation(key: FailureClass): boolean {
  return ESCALATIONS.has(key);
}

export type FailureHints = {
  /** The lane is stuck at its provider (the refused card). */
  stuck?: boolean;
  /** The failure ended a summary request, never a turn. */
  summary?: boolean;
  /** The seat refused another turn after runaway turns. */
  runStop?: boolean;
  /** No healthy model is left for the lane. */
  noHealthyModel?: boolean;
  /** A sign-in failure. */
  signIn?: boolean;
};

/** The class a failed turn's words belong to, by the error's own categories. */
export function failureClassOf(error: string | undefined, hints: FailureHints = {}): FailureClass {
  if (hints.summary) return "summary";
  if (hints.runStop) return "run-stop";
  if (hints.stuck) return "refused-stuck";
  if (hints.noHealthyModel) return "no-healthy-model";
  if (hints.signIn) return "sign-in";
  const words = (error ?? "").toLowerCase();
  if (/summariz|summaris/.test(words)) return "summary";
  if (/modedeprecated|\bdeprecated\b|\b410\b/.test(words)) return "deprecated";
  if (/allowance|insufficient.?quota|\bcredits?\b|\bbilling\b/.test(words)) return "allowance";
  if (/resets? in|usage limit|go.?usage.?limit|quota|limit reached/.test(words))
    return "quota-countdown";
  if (/\b429\b|rate.?limit|too many requests|limiting requests/.test(words)) return "rate-limit";
  if (/refus(?:ed|es) (?:the )?(?:reply|request|turn)|\breply refused\b/.test(words))
    return "refused-400";
  if (/picture|image|vision|does not read images/.test(words)) return "pictures";
  if (/timed? ?out|timeout|deadline exceeded/.test(words)) return "timeout";
  if (/\b400\b|bad request|invalid_request|protocol|malformed|unsupported/.test(words))
    return "protocol";
  if (/\b5\d\d\b|server|overload|unavailable|network|econn|socket|connection/.test(words))
    return "server";
  return "other";
}

/**
 * The text a failure card is compared by: whitespace collapsed and trimmed,
 * so reflowed HTML or a trailing newline is the same card. The raw text is
 * kept for display.
 */
export function normalizeFailureText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** Whether two failure cards are the same offer to the captain. */
export function sameFailureCard(
  shown: { title: string; body: string; actions?: unknown },
  next: { title: string; body: string; actions?: unknown },
): boolean {
  return (
    normalizeFailureText(shown.title) === normalizeFailureText(next.title) &&
    normalizeFailureText(shown.body) === normalizeFailureText(next.body) &&
    JSON.stringify(shown.actions ?? []) === JSON.stringify(next.actions ?? [])
  );
}

/** The countdown lead-ins a provider or quota message uses before a duration. */
const COUNTDOWN_LEAD =
  /(\b(?:resets?|reset|tries again|try again|available again|retry|wait)\s+in\s+)((?:\d+\s*(?:days?|d|hours?|h|minutes?|mins?|m|seconds?|secs?|s)\s*)+|(?:\d{1,3}:)?\d{1,2}:\d{2}(?::\d{2})?)/gi;

/** Whole minutes a duration words or colon form names, for rounding. */
function durationSeconds(text: string): number | undefined {
  const colon = /^(?:(\d{1,3}):)?(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(text.trim());
  if (colon) {
    const [a, b, c, d] = [colon[1], colon[2], colon[3], colon[4]];
    if (d !== undefined) {
      return Number(a ?? 0) * 3600 + Number(b) * 60 + Number(c) + Number(d) / 100;
    }
    return Number(a ?? 0) * 3600 + Number(b) * 60 + Number(c);
  }
  let seconds = 0;
  let matched = false;
  const units = /(\d+)\s*(days?|d|hours?|h|minutes?|mins?|m|seconds?|secs?|s)/gi;
  for (const [, amount, unit] of text.matchAll(units)) {
    matched = true;
    const n = Number(amount);
    const u = (unit ?? "").toLowerCase();
    if (u.startsWith("d")) seconds += n * 86_400;
    else if (u.startsWith("h")) seconds += n * 3600;
    else if (u.startsWith("m")) seconds += n * 60;
    else seconds += n;
  }
  return matched ? seconds : undefined;
}

const TEN_MINUTES_S = 10 * 60;

/**
 * A countdown rounded up to the ten-minute tick: a steady ceiling instead of
 * a second-by-second countdown that rewrites the failure card every tick.
 */
export function roundedCountdown(totalSeconds: number): string {
  const rounded = Math.max(TEN_MINUTES_S, Math.ceil(totalSeconds / TEN_MINUTES_S) * TEN_MINUTES_S);
  const hours = Math.floor(rounded / 3600);
  const minutes = Math.floor((rounded % 3600) / 60);
  if (hours > 0) return minutes > 0 ? `${hours}h${minutes}m` : `${hours}h`;
  return `${Math.max(10, minutes)}m`;
}

/** Rewrites every quota countdown in the words to its ten-minute tick. */
export function roundQuotaCountdown(text: string): string {
  return text.replace(COUNTDOWN_LEAD, (whole, lead: string, duration: string) => {
    const seconds = durationSeconds(duration);
    return seconds === undefined ? whole : `${lead}${roundedCountdown(seconds)}`;
  });
}
