/**
 * A provider's slow-down held on one model of an account
 * (`AccountRecord.slowDownHolds`), by model id: the model answered a turn
 * with a rate limit, so its lanes wait that out together rather than each
 * walking its own retry ladder (docs/quota.md, "A hold on a rate-limited
 * model"). The account serves its other models.
 *
 * A hold ends at `endsAt`, when the store names another login, or when a
 * turn on that model answers (`served`). The functions edit the row in
 * place and answer whether it changed, so the vault saves and announces it.
 */

import type { LimitRefusedListener } from "./customApiAccounts";

/** The shortest wait a refusal holds, whatever its Retry-After asks. */
export const SLOW_DOWN_MIN_MS = 10_000;
/** The longest wait a refusal holds: past it the model leaves the routing pool. */
export const SLOW_DOWN_MAX_MS = 10 * 60_000;

export type SlowDownHold = {
  since: number;
  endsAt: number;
  /** How many refusals this hold covers: the wait doubles with each further one. */
  refusals: number;
};

type Row = { slowDownHolds?: Record<string, SlowDownHold> };

/**
 * The account row's holds this book stands for, shaped as an account view
 * carries them (`AccountView.modelHolds`): a computer that runs work sends
 * them its home with its sign-ins. `resetsAt` is `endsAt`, and `slowDown`
 * says the end is the provider's wait, never a plan's reset.
 */
export function rowHolds(
  book: SlowDownHoldBook,
  accountId: string,
): { model: string; since: number; resetsAt: number; slowDown?: true }[] {
  return book.standing(accountId).map((held) => ({
    model: held.model,
    since: held.since,
    resetsAt: held.endsAt,
    slowDown: true as const,
  }));
}

/**
 * Wire the vault's books to the custom connections: a turn one refused with
 * a 429 holds that model for the wait its `Retry-After` set
 * (docs/custom-api.md, "An allowance reader"). The account's own allowance
 * listener reads the reading; this one holds the lanes, which never went
 * anyway when the hub had no reader.
 *
 * Another login on the account ends every hold: the wait belonged to the
 * sign-in the hub refused, and `modelHolds.end` ends a credits hold on the
 * same change for the same reason.
 */
export function holdRefusedTurns(vault: {
  slowDownHolds: SlowDownHoldBook;
  onCustomLimitRefused(listener: LimitRefusedListener): () => void;
  onLoginChange(listener: (accountId: string) => void): () => void;
}): void {
  vault.onCustomLimitRefused((accountId, model, retryAfterMs) =>
    vault.slowDownHolds.hold(accountId, model, retryAfterMs),
  );
  vault.onLoginChange((accountId) => vault.slowDownHolds.end(accountId));
}

function clamp(ms: number): number {
  return Math.min(Math.max(ms, SLOW_DOWN_MIN_MS), SLOW_DOWN_MAX_MS);
}

/**
 * How long a refusal holds, from what the provider asked to wait and how
 * many refusals the hold already covers: `Retry-After` clamped between 10
 * seconds and 10 minutes, doubled for each refusal past the first, and
 * clamped again so a doubling can never outlast the ceiling.
 */
export function slowDownWaitMs(retryAfterMs: number | undefined, refusals: number): number {
  const asked = retryAfterMs !== undefined && Number.isFinite(retryAfterMs) ? retryAfterMs : 0;
  const base = clamp(asked);
  const doublings = Math.max(refusals, 1) - 1;
  return clamp(base * 2 ** Math.min(doublings, 16));
}

/**
 * Hold `model` from now. A refusal while a hold still stands doubles what
 * is left of that hold and counts one more refusal; otherwise a new hold
 * begins at the provider's own wait.
 */
function holdModel(row: Row, model: string, retryAfterMs: number | undefined, now: number): void {
  const standing = row.slowDownHolds?.[model];
  const live = standing && standing.endsAt > now ? standing : undefined;
  const refusals = (live?.refusals ?? 0) + 1;
  const wait = slowDownWaitMs(retryAfterMs, refusals);
  const endsAt = now + wait;
  row.slowDownHolds = {
    ...row.slowDownHolds,
    [model]: live
      ? { ...live, endsAt: Math.max(endsAt, live.endsAt), refusals }
      : { since: now, endsAt, refusals },
  };
}

/** The hold standing on `model`, or undefined once its end has passed. */
function standingHold(row: Row, model: string, now: number): SlowDownHold | undefined {
  const standing = row.slowDownHolds?.[model];
  return standing && standing.endsAt > now ? { ...standing } : undefined;
}

/** The held models whose end has passed. */
function lapsedHolds(row: Row, now: number): string[] {
  return Object.entries(row.slowDownHolds ?? {})
    .filter(([, hold]) => hold.endsAt <= now)
    .map(([model]) => model);
}

/** End the named holds, or every one. Answers whether any ended. */
function endHolds(row: Row, models?: readonly string[]): boolean {
  const holds = row.slowDownHolds;
  if (!holds) return false;
  const kept = Object.entries(holds).filter(
    ([model]) => models !== undefined && !models.includes(model),
  );
  if (kept.length === Object.keys(holds).length) return false;
  if (kept.length > 0) row.slowDownHolds = Object.fromEntries(kept);
  else delete row.slowDownHolds;
  return true;
}

/** Where the book reads and saves the account rows (the vault, their one writer). */
export type SlowDownHoldRows = {
  row(accountId: string): Row | undefined;
  save(): void;
  /** A hold began, moved its end, or ended: serveability listeners hear it (`AccountVault.onCutOffChange`). */
  changed(accountId: string): void;
  now(): number;
};

/** The vault's slow-down holds, over its rows. */
export class SlowDownHoldBook {
  constructor(private readonly rows: SlowDownHoldRows) {}

  /**
   * Hold `model` from now, doubling a wait that still stands (`holdModel`).
   * A repeat refusal announces too, even though `since` stays where it was:
   * the row's readers (a helper's sign-in row, the work presentation) name
   * the wait's end, which moved, while the ladder's wake dedupes on `since`,
   * so no lane is told twice.
   */
  hold(accountId: string, model: string, retryAfterMs?: number): void {
    const row = this.rows.row(accountId);
    if (!row) return;
    holdModel(row, model, retryAfterMs, this.rows.now());
    this.rows.save();
    this.rows.changed(accountId);
  }

  /** The hold standing on one model of the account, until its end. */
  held(accountId: string, model: string): SlowDownHold | undefined {
    const row = this.rows.row(accountId);
    if (!row) return undefined;
    this.prune(row);
    return standingHold(row, model, this.rows.now());
  }

  /** Every hold standing on the account, until its end, as its row reports them. */
  standing(accountId: string): { model: string; since: number; endsAt: number }[] {
    const row = this.rows.row(accountId);
    if (!row) return [];
    this.prune(row);
    const now = this.rows.now();
    return Object.entries(row.slowDownHolds ?? {})
      .filter(([, hold]) => hold.endsAt > now)
      .map(([model, hold]) => ({ model, since: hold.since, endsAt: hold.endsAt }));
  }

  /** A turn on `model` answered, so its slow-down is over. Answers whether a hold stood. */
  served(accountId: string, model: string): boolean {
    const row = this.rows.row(accountId);
    if (!row?.slowDownHolds?.[model]) return false;
    this.end(accountId, [model]);
    return true;
  }

  /** End the named holds on the account, or every one. */
  end(accountId: string, models?: readonly string[]): void {
    const row = this.rows.row(accountId);
    if (!row || !endHolds(row, models)) return;
    this.rows.save();
    this.rows.changed(accountId);
  }

  /**
   * Drop holds whose wait has passed. A read does this, so it saves but
   * announces nothing: the hold's end is its own wait, which the ladder's
   * tick reads, never a transition worth telling every lane about.
   */
  private prune(row: Row): void {
    if (!endHolds(row, lapsedHolds(row, this.rows.now()))) return;
    this.rows.save();
  }
}
