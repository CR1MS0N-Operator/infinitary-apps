import { breakerFailureReason, type RouteHoldReason } from "../pi/modelHolds";
import type { FirstmateAgentOptions } from "./firstmateAgent";

/** The seat members the first mate's breaker reads. */
export type FirstmateBreakerSeat = {
  boundAccountId: string | undefined;
  modelRef(): { provider: string; id: string } | null;
};

/**
 * The first mate's side of the shared breaker (upstream issue #3699): recorded 429/410
 * failures, hold reads, early clears on an answered turn, and the half-open
 * probe fence.
 */
export class FirstmateBreaker {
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
    reason: RouteHoldReason;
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
  }

  /** The half-open probe fence at a turn attempt on the seat's account and model. */
  probeGate(): { ok: true } | { ok: false; until: number } {
    const accountId = this.seat.boundAccountId;
    const model = this.seat.modelRef()?.id;
    if (!accountId || !model) return { ok: true };
    return this.options.flagship?.probeGate(accountId, model) ?? { ok: true };
  }
}

/** The failure a turn end carries, when it failed or broke. */
type TurnFailure = {
  error: string | undefined;
  pausing: boolean;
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
  if (!failed || !error || pausing) return undefined;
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
