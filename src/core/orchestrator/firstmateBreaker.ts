import type { ReplyRefused } from "@shared/customReplyRules";
import {
  type BreakerFailureReason,
  breakerFailureReason,
  chooseFallback,
  type FallbackCandidate,
  fallbackAnnouncement,
  fallbackAskBody,
  fallbackAskQuestion,
} from "./fallbackGate";
import type { FirstmateAgentOptions } from "./firstmateAgent";
import { fallbackCandidates } from "./firstmateModelPick";
import type { TurnEnd } from "./firstmateTurn";

/** The seat members the first mate's breaker and fallback paths read. */
export type FirstmateBreakerSeat = {
  boundAccountId: string | undefined;
  modelRef(): { provider: string; id: string } | null;
  refusals: { raiseStuckCard(error: string, replyRefused: ReplyRefused | undefined): void };
  raiseSessionFailureCard(message: string): void;
  moveFlagship(
    target: string,
    automatic?: { reason: "rate_limit" | "deprecated"; recordLine: string; holdUntil?: number },
  ): Promise<void>;
};

/** The one alternate a failed summary may retry on: same provider, different model, unheld. */
export function summaryAlternateFor(
  options: FirstmateAgentOptions,
  model: { provider: string; id: string },
): { provider: string; id: string } | undefined {
  return options
    .availableModels()
    .find(
      (entry) =>
        entry.provider === model.provider &&
        entry.id !== model.id &&
        options.flagship?.modelServableAnywhere(entry.provider, entry.id) !== false,
    );
}

/**
 * The first mate's side of the shared breaker and the automatic fallback gate
 * (SCR-1596): recorded 429/410 failures, hold reads, early clears on an
 * answered turn, and the one writer of the failure card at turn end.
 */
export class FirstmateBreaker {
  /** The key of the move-ask card standing now, and the one the captain kept waiting. */
  private pendingAsk: string | undefined;
  private declinedAsk: string | undefined;

  constructor(
    private readonly options: FirstmateAgentOptions,
    private readonly seat: FirstmateBreakerSeat,
  ) {}

  /** The shared breaker's current hold on the seat's account and model, if any. */
  heldUntil(): number | undefined {
    const accountId = this.seat.boundAccountId;
    const model = this.seat.modelRef()?.id;
    if (!accountId || !model) return undefined;
    return this.options.flagship?.modelHeldUntil(accountId, model);
  }

  /** Record a 429 or 410 failure on the seat's account and model with the shared breaker. */
  recordRouteFailure(failure: {
    reason: "rate_limit" | "deprecated" | "quota" | "server";
    evidence: string;
    retryAfterMs?: number;
    status?: number;
  }): number | undefined {
    const accountId = this.seat.boundAccountId;
    const model = this.seat.modelRef()?.id;
    if (!accountId || !model) return undefined;
    const opened = this.options.flagship?.recordRouteFailure(accountId, { model, ...failure });
    return opened?.until ?? this.heldUntil();
  }

  /** The provider answered a turn on this seat: clear its breaker hold early. */
  noteAnswered(): void {
    const accountId = this.seat.boundAccountId;
    const model = this.seat.modelRef()?.id;
    if (accountId && model) this.options.flagship?.noteAnswered(accountId, model);
    this.pendingAsk = undefined;
    this.declinedAsk = undefined;
  }

  /** Remember where a move left the seat: an automatic timed-hold move records the way back. */
  rememberMovedFrom(
    providerId: string,
    automatic?: { reason: "rate_limit" | "deprecated" },
    fromAccount?: string,
    fromProvider?: string,
  ): void {
    const settings = this.options.settings;
    const movedFrom = settings.getFirstmateMovedFrom();
    if (automatic) {
      if (automatic.reason === "rate_limit" && fromAccount && fromProvider) {
        const model = settings.getFirstmateModel()?.id;
        settings.setFirstmateMovedFrom({
          providerId: fromProvider,
          accountId: fromAccount,
          class: "no_headroom",
          ...(model ? { model } : {}),
        });
      } else if (movedFrom) settings.setFirstmateMovedFrom(null);
      return;
    }
    const pause = fromAccount ? this.options.flagship?.pause(fromAccount) : undefined;
    if (movedFrom?.providerId === providerId) settings.setFirstmateMovedFrom(null);
    else if (fromAccount && fromProvider && fromProvider !== providerId && pause)
      settings.setFirstmateMovedFrom({
        providerId: fromProvider,
        accountId: fromAccount,
        class: pause.class,
      });
  }

  /** The half-open probe fence at a turn attempt on the seat's account and model. */
  probeGate(): { ok: true } | { ok: false; until: number } {
    const accountId = this.seat.boundAccountId;
    const model = this.seat.modelRef()?.id;
    if (!accountId || !model) return { ok: true };
    return this.options.flagship?.probeGate(accountId, model) ?? { ok: true };
  }

  /** The captain pressed Keep waiting: the same ask stays down for this hold. */
  declineFallbackAsk(): void {
    if (this.pendingAsk !== undefined) this.declinedAsk = this.pendingAsk;
    this.pendingAsk = undefined;
    this.options.supervisor.cards.hostCards.withdrawFallbackAskCard("kept-waiting");
  }

  /** A move answers the move-ask card and clears its pending or declined hold. */
  clearAsk(): void {
    this.pendingAsk = undefined;
    this.declinedAsk = undefined;
    this.options.supervisor.cards.hostCards.withdrawFallbackAskCard("moved");
  }

  /**
   * The one writer of the first mate's failure card at a turn's end
   * (`FirstmateAgent.closeTurn`): stuck/refused > sign-in > plain failure.
   * A summary failure, a pausing cut-off and the conversation's own first
   * recovery write no failure card.
   */
  showTurnFailure(
    failure: { error?: string; replyRefused?: ReplyRefused; pausing: boolean },
    options: {
      stuck: boolean;
      summary: boolean;
      recoveryAttempted: boolean;
      fallbackHandled?: boolean;
    },
  ): void {
    if (failure.pausing || options.summary || options.fallbackHandled) return;
    if (options.stuck) {
      this.seat.refusals.raiseStuckCard(failure.error ?? "", failure.replyRefused);
      return;
    }
    this.seat.raiseSessionFailureCard(failure.error ?? "");
  }

  /**
   * A held first-mate model's automatic 410/429 fallback through the cost/slot
   * gate: an allowed target moves and is announced; a gated one raises the
   * move-ask card; none waits.
   */
  fallbackAfterHold(
    reason: BreakerFailureReason,
    holdUntil = this.heldUntil(),
  ): "moved" | "asked" | "none" {
    const current = this.seat.modelRef();
    const flagship = this.options.flagship;
    if (!current || !flagship) return "none";
    const candidate = (model: {
      provider: string;
      id: string;
      name?: string;
    }): FallbackCandidate => ({
      provider: model.provider,
      id: model.id,
      ...(model.name ? { name: model.name } : {}),
      rates: flagship.modelCost(model),
      slots: this.options.slotsOf?.(model),
    });
    const from = candidate(current);
    const candidates = fallbackCandidates(
      this.options,
      current,
      (model) =>
        !flagship.modelServableAnywhere(model.provider, model.id) ||
        flagship.deriveForProvider(model.provider, model.id) === undefined,
    ).map(candidate);
    const choice = chooseFallback(from, candidates);
    if (choice.kind === "move") {
      const announced = fallbackAnnouncement(from, choice.to, reason, { holdUntil });
      void this.seat.moveFlagship(`${choice.to.provider}/${choice.to.id}`, {
        reason,
        recordLine: announced.recordLine,
        ...(holdUntil !== undefined ? { holdUntil } : {}),
      });
      this.options.broadcastEvent({ type: "firstmate_note", text: announced.feedLine });
      this.clearAsk();
      return "moved";
    }
    if (choice.kind === "ask") {
      const key = `${from.provider}/${from.id}->${choice.to.provider}/${choice.to.id}@${holdUntil ?? ""}`;
      if (this.declinedAsk === key) return "none";
      this.pendingAsk = key;
      const question = fallbackAskQuestion(from, choice.to, choice.reason);
      const others = candidates.filter(
        (entry) => !(entry.provider === choice.to.provider && entry.id === choice.to.id),
      );
      this.options.supervisor.cards.hostCards.addFirstmateFallbackAskCard({
        question,
        body: fallbackAskBody({
          question,
          from,
          to: choice.to,
          ...(holdUntil !== undefined ? { heldUntil: holdUntil } : {}),
          others,
        }),
        to: choice.to,
      });
      return "asked";
    }
    return "none";
  }
}

/** The failure a turn end carries, when it failed or broke. */
type TurnFailure = {
  error: string | undefined;
  cutOff: { resetsAt?: number } | undefined;
  pausing: boolean;
  recoverContext: boolean;
  summaryFailure: boolean;
  retryAfterMs: number | undefined;
  status: number | undefined;
};

/** Classify a failed turn's provider error as a 410 or 429 breaker failure, if it is one. */
export function recordTurnFailure(
  breaker: FirstmateBreaker,
  failure: TurnFailure | undefined,
  failed: boolean,
  pausing: boolean,
): number | undefined {
  const error = failure?.error;
  if (!failed || !error || failure.summaryFailure || pausing) return undefined;
  const status = failure.status;
  const reason = breakerFailureReason(error, status);
  if (!reason) return undefined;
  return breaker.recordRouteFailure({
    reason,
    evidence: error.slice(0, 200),
    ...(failure.retryAfterMs !== undefined ? { retryAfterMs: failure.retryAfterMs } : {}),
    ...(status !== undefined ? { status } : {}),
  });
}

/** The inbox release options for a failed turn: a cut-off reset, else the breaker's hold end. */
export function turnFailureRelease(
  cutOff: { resetsAt?: number } | undefined,
  heldUntil: number | undefined,
): { notBefore?: number; dueAt?: number } {
  if (cutOff?.resetsAt !== undefined) return { notBefore: cutOff.resetsAt };
  if (heldUntil !== undefined) return { dueAt: heldUntil };
  return {};
}

/** Show the turn's failure after its end: an allowed fallback counts as handled and writes no card. */
export function showTurnEndFailure(
  breaker: FirstmateBreaker,
  end: TurnEnd,
  options: {
    stuck: boolean;
    summary: boolean;
    recoveryAttempted: boolean;
    heldUntil: number | undefined;
  },
): void {
  if (end.kind === "clean") return;
  const failure = end.failure;
  const fallbackHandled =
    options.heldUntil !== undefined && !failure.summaryFailure
      ? breaker.fallbackAfterHold(
          breakerFailureReason(failure.error ?? "", failure.status) ?? "rate_limit",
          options.heldUntil,
        ) !== "none"
      : false;
  breaker.showTurnFailure(failure, {
    stuck: options.stuck,
    summary: options.summary,
    recoveryAttempted: options.recoveryAttempted,
    fallbackHandled,
  });
}
