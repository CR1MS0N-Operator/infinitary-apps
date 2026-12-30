import type { ModelHoldBook, RouteFailure } from "./modelHolds";

/** Who hears a custom connection's 429 refusal and what the breaker needs of it. */
export type CustomLimitRefusedListener = (
  accountId: string,
  refusal?: { model: string; retryAfterMs?: number; status?: number },
) => void;

/** What the vault gives the breaker: its hold rows, quota cut-off and model snapshots. */
export type BreakerVaultHost = {
  modelHolds: ModelHoldBook;
  cutOff?(accountId: string): { class: string; since: number; resetsAt?: number } | undefined;
  availableModelsByAccount(): readonly {
    accountId: string;
    models: readonly { id: string }[];
  }[];
  piModelRuntimes(): readonly {
    getAvailableSnapshot(): readonly {
      provider: string;
      id: string;
      cost?: { input?: number; output?: number; cacheRead?: number; cacheWrite?: number };
    }[];
  }[];
};

/** A model's listed rates (USD per million tokens). */
export type ListedRates = {
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheWrite?: number;
};

/**
 * The shared breaker's view of one account vault: model and account holds,
 * answered turns, recorded provider failures, and model pricing. Kept out of
 * `AccountVault` so the vault stays under its size limit and the breaker owns
 * its own reads.
 */
export class BreakerVault {
  constructor(private readonly host: BreakerVaultHost) {}

  /** The shared breaker's hold standing on one model of the account. */
  routeHeld(
    accountId: string,
    model: string,
  ): { since: number; until: number; reason: string } | undefined {
    return this.host.modelHolds.routeHeld(accountId, model);
  }

  /** The account-wide hold standing now: a typed quota cut-off or the breaker's roll-up. */
  accountHeld(accountId: string): { since: number; resetsAt?: number; reason: string } | undefined {
    const held = this.host.modelHolds.accountHeld(accountId);
    if (held) return held;
    const cut = this.host.cutOff?.(accountId);
    if (cut?.class === "no_headroom" && cut.resetsAt !== undefined)
      return { since: cut.since, resetsAt: cut.resetsAt, reason: "quota" };
    return undefined;
  }

  /** An answered turn on the account and model clears its breaker hold early. */
  noteAnswered(accountId: string, model: string): void {
    this.host.modelHolds.answered(accountId, model);
  }

  /** Record one provider failure on the shared breaker. */
  recordRouteFailure(
    accountId: string,
    failure: RouteFailure,
  ): { opened: "model" | "account" | null; until?: number } {
    return this.host.modelHolds.recordFailure(accountId, failure);
  }

  /** The half-open probe fence at a turn attempt (`ModelHoldBook.probeGate`). */
  probeGate(accountId: string, model: string): { ok: true } | { ok: false; until: number } {
    return this.host.modelHolds.probeGate(accountId, model);
  }

  /** A catalog refresh that still lists a model retires its 410 quarantine. */
  retireListedDeprecated(): void {
    for (const account of this.host.availableModelsByAccount())
      for (const model of account.models)
        this.host.modelHolds.retireDeprecated(account.accountId, model.id);
  }

  /** A model's listed rates, from its Pi runtime when loaded. */
  modelCost(ref: { provider: string; id: string }): ListedRates | undefined {
    for (const runtime of this.host.piModelRuntimes()) {
      const model = runtime
        .getAvailableSnapshot()
        .find((entry) => entry.provider === ref.provider && entry.id === ref.id);
      if (model?.cost)
        return {
          input: model.cost.input,
          output: model.cost.output,
          cacheRead: model.cost.cacheRead,
          cacheWrite: model.cost.cacheWrite,
        };
    }
    return undefined;
  }
}
