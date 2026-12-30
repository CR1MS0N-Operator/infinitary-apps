import * as m from "@shared/i18n/messages.generated";
import type { CrewCore } from "./crewCore";
import {
  type BreakerFailureReason,
  bestSlot,
  chooseFallback,
  type FallbackCandidate,
  type FallbackRefusal,
  fallbackAnnouncement,
  fallbackAskBody,
  fallbackRefusalWhy,
  SLOT_RANK,
} from "./fallbackGate";

type HeldRef = { provider: string; id: string };

function orderRank(candidate: FallbackCandidate, from: FallbackCandidate): number {
  if (candidate.provider === from.provider && candidate.id === from.id) return 0;
  if (candidate.provider !== from.provider) return 10;
  const fromSlot = bestSlot(from.slots);
  const slot = bestSlot(candidate.slots);
  if (!fromSlot || !slot) return 1;
  if (slot === fromSlot) return 2;
  if (SLOT_RANK[slot] > SLOT_RANK[fromSlot]) return 3 + (SLOT_RANK[slot] - SLOT_RANK[fromSlot]);
  return 7 + (SLOT_RANK[fromSlot] - SLOT_RANK[slot]);
}

/**
 * The crew half of the shared breaker's 410/429 fallback: at the turn
 * boundary where a hold opens, an allowed move goes through `TaskMoves` and
 * is announced, a gated one raises the crewmate's move-ask card, and a hold
 * with no candidate waits.
 */
export class CrewFallback {
  /** The ask standing for each task, and the one the captain kept waiting. */
  private readonly pending = new Map<string, string>();
  private readonly declined = new Map<string, string>();

  constructor(private readonly core: CrewCore) {}

  private nameOf(model: HeldRef): string {
    return this.core.options.modelName?.(model) ?? model.id;
  }

  private candidateFor(ref: HeldRef): FallbackCandidate {
    return {
      provider: ref.provider,
      id: ref.id,
      name: this.nameOf(ref),
      rates: this.core.options.modelCost?.(ref),
      slots: this.core.options.router?.slotsOf(ref),
    };
  }

  /** A 410/429 hold opened on the task's model: move, ask, or stay held. */
  afterHold(input: {
    taskId: string;
    accountId: string;
    model: HeldRef;
    reason: BreakerFailureReason;
    holdUntil?: number;
  }): "moved" | "asked" | "none" {
    const { taskId, accountId, model, reason, holdUntil } = input;
    const record = this.core.options.tasks.get(taskId);
    if (!record) return "none";
    const router = this.core.options.router;
    const accounts = this.core.options.accounts;
    const from = this.candidateFor(model);
    const sameModelOtherAccount =
      accounts?.runOutTarget?.(taskId, from.provider, accountId, from.id) !== undefined;
    const pool = (router?.availableModels?.() ?? []).filter((ref) => {
      if (ref.provider === from.provider && ref.id === from.id) return sameModelOtherAccount;
      return accounts?.onlyHeld?.(taskId, ref.provider, ref.id, record.deviceId) !== true;
    });
    const candidates = pool
      .map((ref) => this.candidateFor(ref))
      .sort((a, b) => orderRank(a, from) - orderRank(b, from));
    const choice = chooseFallback(from, candidates);
    const handle = record.key || record.id;
    const keyOf = (to: HeldRef) =>
      `${from.provider}/${from.id}->${to.provider}/${to.id}@${holdUntil ?? ""}`;
    if (choice.kind === "move") {
      const announced = fallbackAnnouncement(from, choice.to, reason, {
        ...(holdUntil !== undefined ? { holdUntil } : {}),
        task: handle,
      });
      const same = choice.to.provider === from.provider && choice.to.id === from.id;
      this.pending.delete(taskId);
      this.declined.delete(taskId);
      this.core.cards.hostCards.withdrawCrewFallbackAskCard(taskId, "moved");
      void this.core.moves
        .requestMove(
          taskId,
          same
            ? { by: "firstmate", carryOn: true }
            : { by: "firstmate", model: `${choice.to.provider}/${choice.to.id}` },
        )
        .then((answer) => {
          if (!answer.ok) {
            this.ask(taskId, handle, from, choice.to, "unknown-price", candidates, holdUntil);
            return;
          }
          this.core.options.broadcastEvent({
            type: "firstmate_note",
            text: announced.feedLine,
            taskId,
          });
          this.core.options.tasks.note(taskId, announced.recordLine, { news: false });
        })
        .catch((caught) => console.warn("[crew] the fallback move could not run:", caught));
      return "moved";
    }
    if (choice.kind === "ask") {
      const key = keyOf(choice.to);
      if (this.declined.get(taskId) === key) return "none";
      this.ask(taskId, handle, from, choice.to, choice.reason, candidates, holdUntil);
      this.pending.set(taskId, key);
      return "asked";
    }
    return "none";
  }

  private ask(
    taskId: string,
    handle: string,
    from: FallbackCandidate,
    to: FallbackCandidate,
    reason: FallbackRefusal,
    candidates: readonly FallbackCandidate[],
    holdUntil?: number,
  ): void {
    const question = m.firstFallbackCrewAsk({
      task: handle,
      from: from.name ?? from.id,
      to: to.name ?? to.id,
      why: fallbackRefusalWhy(reason),
    });
    const others = candidates.filter(
      (candidate) => !(candidate.provider === to.provider && candidate.id === to.id),
    );
    this.core.cards.hostCards.addCrewFallbackAskCard({
      taskId,
      title: m.firstFallbackCrewTitle(),
      question,
      body: fallbackAskBody({
        question,
        from,
        to,
        ...(holdUntil !== undefined ? { heldUntil: holdUntil } : {}),
        others,
      }),
      to,
    });
  }

  /** The crew fallback card's Keep waiting: the same ask stays down for this hold. */
  decline(taskId: string): void {
    const key = this.pending.get(taskId);
    if (key !== undefined) this.declined.set(taskId, key);
    this.pending.delete(taskId);
    this.core.cards.hostCards.withdrawCrewFallbackAskCard(taskId, "kept-waiting");
  }
}
