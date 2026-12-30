import * as m from "@shared/i18n/messages.generated";
import type { Slot } from "@shared/modelSlots";
import { resetWhen } from "@shared/modelWhy";

/**
 * The automatic 410/429 fallback gate: a held model may move on its own only
 * to a target no more expensive on any listed rate, at no lower slot, with
 * both rate and slot known. Every other candidate stays held and waits for the
 * captain's move-ask card.
 */
export type ModelRates = {
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheWrite?: number;
};

export type FallbackCandidate = {
  provider: string;
  id: string;
  name?: string;
  rates?: ModelRates;
  slots?: readonly Slot[];
};

export type FallbackRefusal =
  | "unknown-price"
  | "costlier"
  | "unknown-slot"
  | "lower-slot"
  | "cross-provider";

export type FallbackVerdict = { allowed: true } | { allowed: false; reason: FallbackRefusal };

export type FallbackChoice =
  | { kind: "move"; to: FallbackCandidate }
  | { kind: "ask"; to: FallbackCandidate; reason: FallbackRefusal }
  | { kind: "none" };

export type BreakerFailureReason = "rate_limit" | "deprecated";

export const SLOT_RANK: Record<Slot, number> = { low: 0, medium: 1, high: 2, premium: 3 };
const RATE_KEYS = ["input", "output", "cacheRead", "cacheWrite"] as const;

function knownRate(value: number | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/**
 * Classify a failed turn's provider error as a 429 or 410 breaker failure, if
 * it is one. A 410 quarantines the model at once; a bare mention of the word
 * "deprecated" without a 410 status or a model-deprecation shape is not one,
 * so a 400 about a deprecated parameter never holds a working model out.
 */
export function breakerFailureReason(
  error: string,
  status?: number,
): BreakerFailureReason | undefined {
  if (status === 410) return "deprecated";
  if (status === 429) return "rate_limit";
  if (
    status === undefined &&
    /mode\s*deprecated|\bmodel\b[^.]{0,60}\bdeprecat|deprecat\w*[^.]{0,60}\bmodel\b/i.test(error)
  )
    return "deprecated";
  if (/\b429\b|rate.?limit|limiting requests|too many requests/i.test(error)) return "rate_limit";
  return undefined;
}

/** The best slot a model is placed in, from its slot record. */
export function bestSlot(slots: readonly Slot[] | undefined): Slot | undefined {
  if (!slots || slots.length === 0) return undefined;
  const first = slots[0];
  if (!first) return undefined;
  let best = first;
  for (const slot of slots) if (SLOT_RANK[slot] > SLOT_RANK[best]) best = slot;
  return best;
}

/** Whether a held model may move to this target on its own. */
export function fallbackAllowed(from: FallbackCandidate, to: FallbackCandidate): FallbackVerdict {
  if (from.provider === to.provider && from.id === to.id) return { allowed: true };
  // A cross-provider move is a model change: it keeps its own press.
  if (from.provider !== to.provider) return { allowed: false, reason: "cross-provider" };
  let compared = 0;
  let unknown = false;
  for (const key of RATE_KEYS) {
    const source = from.rates?.[key];
    const target = to.rates?.[key];
    if (source === undefined && target === undefined) continue;
    if (!knownRate(source) || !knownRate(target)) {
      unknown = true;
      continue;
    }
    compared += 1;
    if (target > source) return { allowed: false, reason: "costlier" };
  }
  if (unknown || compared === 0) return { allowed: false, reason: "unknown-price" };
  const fromSlot = bestSlot(from.slots);
  const toSlot = bestSlot(to.slots);
  if (!fromSlot || !toSlot) return { allowed: false, reason: "unknown-slot" };
  if (SLOT_RANK[toSlot] < SLOT_RANK[fromSlot]) return { allowed: false, reason: "lower-slot" };
  return { allowed: true };
}

/**
 * Choose the fallback from an ordered candidate list: the first allowed target
 * moves by itself; when none is allowed, the first candidate becomes the
 * move-ask card's question.
 */
export function chooseFallback(
  from: FallbackCandidate,
  candidates: readonly FallbackCandidate[],
): FallbackChoice {
  let ask: { to: FallbackCandidate; reason: FallbackRefusal } | undefined;
  for (const candidate of candidates) {
    const verdict = fallbackAllowed(from, candidate);
    if (verdict.allowed) return { kind: "move", to: candidate };
    ask ??= { to: candidate, reason: verdict.reason };
  }
  return ask ? { kind: "ask", ...ask } : { kind: "none" };
}

function rateValue(value: number): string {
  return String(Number(value.toFixed(4)));
}

function allRates(rates: ModelRates | undefined): rates is Required<ModelRates> {
  return rates !== undefined && RATE_KEYS.every((key) => knownRate(rates[key]));
}

function ratesWord(rates: ModelRates | undefined): string {
  if (!allRates(rates)) return m.firstFallbackRatesUnknown();
  return m.firstFallbackRates({
    inRate: rateValue(rates.input),
    outRate: rateValue(rates.output),
    cacheReadRate: rateValue(rates.cacheRead),
    cacheWriteRate: rateValue(rates.cacheWrite),
  });
}

function slotWord(slots: readonly Slot[] | undefined): string {
  const slot = bestSlot(slots);
  return slot ? m.firstFallbackSlot({ slot }) : m.firstFallbackSlotUnknown();
}

/** One candidate's rates and slot in the localized words the announcement and card show. */
export function fallbackFacts(candidate: FallbackCandidate): string {
  return m.firstFallbackFacts({
    rates: ratesWord(candidate.rates),
    slot: slotWord(candidate.slots),
  });
}

function plainFacts(candidate: FallbackCandidate): string {
  const rates = candidate.rates;
  const listed =
    rates && allRates(rates) ? RATE_KEYS.map((key) => rateValue(rates[key])).join("/") : "unknown";
  const slot = bestSlot(candidate.slots) ?? "unknown";
  // i18n-exempt: an English task-record line beside the other English record entries.
  return `rates ${listed} USD/M slot ${slot}`;
}

function heldWord(holdUntil: number | undefined, now = Date.now()): string {
  return holdUntil !== undefined
    ? m.firstFallbackHeldUntil({ when: resetWhen(holdUntil, now) })
    : m.firstFallbackHeldNoUntil();
}

function plainHeld(holdUntil: number | undefined): string {
  // i18n-exempt: an English task-record word beside the other English record entries.
  if (holdUntil === undefined) return "held until ready";
  // i18n-exempt: an English task-record line beside the other English record entries.
  return `held until ${new Date(holdUntil).toISOString()}`;
}

export type FallbackAnnouncementOptions = {
  holdUntil?: number;
  now?: number;
  /** The task's handle when the move is a crewmate's; absent for the first mate. */
  task?: string;
};

/** The words a gated move's question gives for its refusal. */
export function fallbackRefusalWhy(reason: FallbackRefusal): string {
  switch (reason) {
    case "costlier":
      return m.firstFallbackCostsMore();
    case "lower-slot":
      return m.firstFallbackLowerSlot();
    case "unknown-slot":
      return m.firstFallbackUnknownSlot();
    case "cross-provider":
      return m.firstFallbackOtherProvider();
    case "unknown-price":
      return m.firstFallbackUnknownPrice();
  }
}

/** Both models with their rates and slots, as the announcement and card show them. */
export function fallbackDetails(from: FallbackCandidate, to: FallbackCandidate): string {
  return m.firstFallbackDetails({
    from: from.name ?? from.id,
    fromFacts: fallbackFacts(from),
    to: to.name ?? to.id,
    toFacts: fallbackFacts(to),
  });
}

/** The feed line and task-record line every automatic fallback carries. */
export function fallbackAnnouncement(
  from: FallbackCandidate,
  to: FallbackCandidate,
  reason: BreakerFailureReason,
  options: FallbackAnnouncementOptions = {},
): { feedLine: string; recordLine: string } {
  const why = reason === "deprecated" ? m.firstFallbackDeprecated() : m.firstFallbackRateLimited();
  const held = heldWord(options.holdUntil, options.now);
  const details = fallbackDetails(from, to);
  const feedLine =
    options.task !== undefined
      ? `${m.firstFallbackCrewMoved({ task: options.task, from: from.name ?? from.id, to: to.name ?? to.id, why })} ${details} ${held}`
      : `${m.firstFallbackMoved({ from: from.name ?? from.id, to: to.name ?? to.id, why })} ${details} ${held}`;
  const recordLine = `fallback ${from.provider}/${from.id} -> ${to.provider}/${to.id}: ${reason}; from ${plainFacts(from)}; to ${plainFacts(to)}; ${plainHeld(options.holdUntil)}`;
  return { feedLine, recordLine };
}

/** The move-ask card's question when a held model's only fallback is gated. */
export function fallbackAskQuestion(
  from: { provider: string; id: string },
  to: { provider: string; id: string },
  reason: FallbackRefusal,
): string {
  return m.firstFallbackAsk({ from: from.id, to: to.id, why: fallbackRefusalWhy(reason) });
}

/**
 * The move-ask card's body: the proposed target with the old and new rates and
 * slots, any other healthy candidates with theirs, and the hold the lane waits
 * out while the card stands.
 */
export function fallbackAskBody(input: {
  question: string;
  from: FallbackCandidate;
  to: FallbackCandidate;
  heldUntil?: number;
  others?: readonly FallbackCandidate[];
  now?: number;
}): string {
  const details = fallbackDetails(input.from, input.to);
  const held = heldWord(input.heldUntil, input.now);
  const others =
    input.others && input.others.length > 0
      ? m.firstFallbackOtherModels({
          list: input.others
            .map((candidate) => `${candidate.name ?? candidate.id} (${fallbackFacts(candidate)})`)
            .join("; "),
        })
      : m.firstFallbackNoOtherModels();
  return `${input.question}\n\n${details} ${held}\n\n${others}`;
}
