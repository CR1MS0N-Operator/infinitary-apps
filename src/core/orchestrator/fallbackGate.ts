import * as m from "@shared/i18n/messages.generated";
import type { Slot } from "@shared/modelSlots";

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

const SLOT_RANK: Record<Slot, number> = { low: 0, medium: 1, high: 2, premium: 3 };
const RATE_KEYS = ["input", "output", "cacheRead", "cacheWrite"] as const;

function knownRate(value: number | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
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

/** The feed line and task-record line every automatic fallback carries. */
export function fallbackAnnouncement(
  from: { provider: string; id: string },
  to: { provider: string; id: string },
  reason: "rate_limit" | "deprecated",
): { feedLine: string; recordLine: string } {
  const why = reason === "deprecated" ? m.firstFallbackDeprecated() : m.firstFallbackRateLimited();
  return {
    feedLine: m.firstFallbackMoved({ from: from.id, to: to.id, why }),
    recordLine: `fallback ${from.provider}/${from.id} -> ${to.provider}/${to.id}: ${reason}`,
  };
}

/** The move-ask card's question when a held model's only fallback is gated. */
export function fallbackAskQuestion(
  from: { provider: string; id: string },
  to: { provider: string; id: string },
  reason: FallbackRefusal,
): string {
  const why =
    reason === "costlier"
      ? m.firstFallbackCostsMore()
      : reason === "lower-slot"
        ? m.firstFallbackLowerSlot()
        : reason === "unknown-slot"
          ? m.firstFallbackUnknownSlot()
          : reason === "cross-provider"
            ? m.firstFallbackOtherProvider()
            : m.firstFallbackUnknownPrice();
  return m.firstFallbackAsk({ from: from.id, to: to.id, why });
}
