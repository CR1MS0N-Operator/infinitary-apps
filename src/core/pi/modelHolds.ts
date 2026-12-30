/**
 * Spent allowances held on one model of an account (`AccountRecord.modelHolds`),
 * by model id: a credits-only model the provider refused while the plan's
 * own allowance had room, or a model whose group's own limit is spent
 * (`limit`, the group's name, as an Antigravity usage report names it). The
 * account serves its other models.
 *
 * A hold ends at `resetsAt`, when the store names another login, on the
 * captain's Try again (`AccountVault.tryPastSpent`), or when a reading shows
 * more usage credits left than `creditsLeft`, the least the sensor read
 * since it was held (`creditsRose`). The functions edit the row in place and
 * answer whether it changed, so the vault saves and announces it.
 */
export type ModelHold = { since: number; resetsAt: number; creditsLeft?: number; limit?: string };

/** Why a model or account is held by the shared breaker. */
export type RouteHoldReason = "rate_limit" | "deprecated" | "quota" | "server";

/** A model held by the shared breaker, with the strikes that opened it. */
export type RouteHold = {
  since: number;
  until: number;
  reason: RouteHoldReason;
  strikes: number;
  evidence: string;
  lastStrikeAt?: number;
  probeUntil?: number;
};

/** An account-wide hold, for a spent allowance or when two models were rate-limited. */
export type AccountHold = {
  reason: RouteHoldReason;
  since: number;
  resetsAt?: number;
};

/** Why a provider failure counts toward the shared breaker. */
export type BreakerFailureReason = "rate_limit" | "deprecated";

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

/** How long failures count toward one model's strikes. */
export const RATE_WINDOW_MS = 10 * 60_000;
/** Failures on one account and model that open its hold. */
export const ROUTE_FAILURE_STRIKES = 3;
/** The most a provider's Retry-After may hold a model. */
export const RETRY_AFTER_CAP_MS = 60 * 60_000;
/** The wait a hold opens with, by how many holds it has taken to open (first hold, each failed probe), with jitter. */
export const HOLD_RAMP_MS = [60_000, 5 * 60_000, 15 * 60_000, 30 * 60_000, 60 * 60_000] as const;
/** How long one half-open probe attempt leases a key. */
export const PROBE_LEASE_MS = 2 * 60_000;
/** A model answering 410 ModelDeprecated is held until a catalog refresh still lists it; never truly forever. */
export const DEPRECATED_HOLD_UNTIL = 4_000_000_000_000;

export type Row = {
  modelHolds?: Record<string, ModelHold>;
  routeHolds?: Record<string, RouteHold>;
  accountHold?: AccountHold;
  /** The account's typed cut-off on the row; a `no_headroom` one is the quota account hold. */
  cutOff?: { class: string; since: number; resetsAt?: number };
};

export type RouteFailure = {
  model: string;
  reason: RouteHoldReason;
  evidence: string;
  retryAfterMs?: number;
  resetsAt?: number;
  status?: number;
};

/** The wait one failure opens, using Retry-After, then the reset, then the ramp with ±20% jitter. */
export function holdCooldownMs(
  failure: Pick<RouteFailure, "reason" | "retryAfterMs" | "resetsAt">,
  strikes: number,
  now: number,
  random: () => number = Math.random,
): number {
  if (failure.retryAfterMs !== undefined && failure.retryAfterMs > 0)
    return Math.min(failure.retryAfterMs, RETRY_AFTER_CAP_MS);
  if (failure.resetsAt !== undefined && failure.resetsAt > now) return failure.resetsAt - now;
  if (failure.reason === "deprecated") return DEPRECATED_HOLD_UNTIL - now;
  const rung = Math.max(strikes - ROUTE_FAILURE_STRIKES, 0);
  const base =
    HOLD_RAMP_MS[Math.min(rung, HOLD_RAMP_MS.length - 1)] ?? HOLD_RAMP_MS[HOLD_RAMP_MS.length - 1];
  return Math.max(1, Math.round((base ?? 60_000) * (0.8 + random() * 0.4)));
}

/** The hold standing on a model, once it extends past `now` (a 410 holds indefinitely). */
export function routeStanding(row: Row, model: string, now: number): RouteHold | undefined {
  const hold = row.routeHolds?.[model];
  if (!hold) return undefined;
  // A 410 holds indefinitely; a failure still counting strikes (until = now at its
  // creation) is not a hold.
  if (hold.reason === "deprecated") return { ...hold };
  return hold.until > now && hold.strikes >= ROUTE_FAILURE_STRIKES ? { ...hold } : undefined;
}

/** The account-wide hold standing now, when its reset has not passed. */
export function accountStanding(row: Row, now: number): AccountHold | undefined {
  const cut = row.cutOff;
  if (cut?.class === "no_headroom" && cut.resetsAt !== undefined && cut.resetsAt > now)
    return { since: cut.since, reason: "quota", resetsAt: cut.resetsAt };
  const hold = row.accountHold;
  if (!hold) return undefined;
  if (hold.resetsAt !== undefined && hold.resetsAt <= now) return undefined;
  return { ...hold };
}

/**
 * Record one provider failure for a model: open its hold on the third hit in
 * ten minutes, immediately on 410 ModelDeprecated, and roll up to the account
 * when two of its models are rate-limited in the same window.
 */
export function routeFailure(
  row: Row,
  failure: RouteFailure,
  now: number,
  random: () => number = Math.random,
): { opened: "model" | "account" | null; until?: number; changed: boolean } {
  const activeAccount = accountStanding(row, now);
  if (activeAccount) return { opened: "account", until: activeAccount.resetsAt, changed: false };
  const holds = row.routeHolds ?? {};
  const prev = holds[failure.model];
  const activePrev =
    prev && prev.until > now && prev.strikes >= ROUTE_FAILURE_STRIKES ? prev : undefined;
  if (failure.reason === "deprecated") {
    const hold: RouteHold = {
      since: prev?.since ?? now,
      until: DEPRECATED_HOLD_UNTIL,
      reason: "deprecated",
      strikes: (prev?.strikes ?? 0) + 1,
      evidence: failure.evidence,
      lastStrikeAt: now,
    };
    row.routeHolds = { ...holds, [failure.model]: hold };
    return { opened: "model", until: hold.until, changed: true };
  }
  if (activePrev) {
    const until =
      failure.retryAfterMs !== undefined
        ? Math.max(activePrev.until, now + Math.min(failure.retryAfterMs, RETRY_AFTER_CAP_MS))
        : activePrev.until;
    if (until !== activePrev.until) {
      row.routeHolds = {
        ...holds,
        [failure.model]: {
          ...activePrev,
          until,
          evidence: failure.evidence,
          lastStrikeAt: now,
          probeUntil: undefined,
        },
      };
      return { opened: "model", until, changed: true };
    }
    return { opened: "model", until: activePrev.until, changed: false };
  }
  const withinWindow =
    prev !== undefined && now - (prev.lastStrikeAt ?? prev.since) <= RATE_WINDOW_MS;
  const afterProbe = prev !== undefined && prev.probeUntil !== undefined && prev.until <= now;
  const counting = prev !== undefined && (withinWindow || afterProbe);
  const strikes = (counting ? (prev?.strikes ?? 0) : 0) + 1;
  const until = now + holdCooldownMs(failure, strikes, now, random);
  const hold: RouteHold = {
    since: counting && prev ? prev.since : now,
    until,
    reason: failure.reason,
    strikes,
    evidence: failure.evidence,
    lastStrikeAt: now,
  };
  if (strikes < ROUTE_FAILURE_STRIKES) {
    row.routeHolds = { ...holds, [failure.model]: { ...hold, until: now } };
    return { opened: null, changed: true };
  }
  row.routeHolds = { ...holds, [failure.model]: hold };
  if (failure.reason === "rate_limit") {
    const rateModels = Object.entries(row.routeHolds).filter(
      ([, entry]) =>
        entry.reason === "rate_limit" &&
        entry.strikes >= ROUTE_FAILURE_STRIKES &&
        now - (entry.lastStrikeAt ?? entry.since) <= RATE_WINDOW_MS,
    );
    if (rateModels.length >= 2) {
      row.accountHold = { reason: "rate_limit", since: now, resetsAt: until };
      return { opened: "account", until, changed: true };
    }
  }
  return { opened: "model", until, changed: true };
}

/** An answered turn clears the model's hold and strikes, and an account hold with them. */
export function routeAnswered(row: Row, model: string): boolean {
  let changed = false;
  if (row.routeHolds?.[model]) {
    const next = { ...row.routeHolds };
    delete next[model];
    if (Object.keys(next).length > 0) row.routeHolds = next;
    else delete row.routeHolds;
    changed = true;
  }
  if (row.accountHold) {
    delete row.accountHold;
    changed = true;
  }
  return changed;
}

/** Lease the one half-open probe attempt on a lapsed hold. */
export function leaseProbe(row: Row, model: string, now: number): boolean {
  const hold = row.routeHolds?.[model];
  if (!hold || hold.strikes < ROUTE_FAILURE_STRIKES) return false;
  if (hold.reason === "deprecated") return true;
  if (hold.until > now) return false;
  if (hold.probeUntil !== undefined && hold.probeUntil > now) return false;
  row.routeHolds = {
    ...row.routeHolds,
    [model]: { ...hold, probeUntil: now + PROBE_LEASE_MS },
  };
  return true;
}

/**
 * Hold `model` until `resetsAt`. The same model refused again keeps the
 * hold it has, learning a new reset. Answers whether a new hold began, and
 * whether the row changed at all.
 */
function holdModel(
  row: Row,
  model: string,
  hold: { resetsAt: number; creditsLeft?: number; limit?: string },
  now: number,
): { began: boolean; changed: boolean } {
  const standing = row.modelHolds?.[model];
  if (standing && standing.resetsAt > now) {
    if (standing.resetsAt === hold.resetsAt) return { began: false, changed: false };
    row.modelHolds = { ...row.modelHolds, [model]: { ...standing, resetsAt: hold.resetsAt } };
    return { began: false, changed: true };
  }
  row.modelHolds = {
    ...row.modelHolds,
    [model]: {
      since: now,
      resetsAt: hold.resetsAt,
      ...(hold.creditsLeft !== undefined ? { creditsLeft: hold.creditsLeft } : {}),
      ...(hold.limit !== undefined ? { limit: hold.limit } : {}),
    },
  };
  return { began: true, changed: true };
}

/** The hold standing on `model`, or undefined once its reset has passed. */
function standingHold(row: Row, model: string, now: number): ModelHold | undefined {
  const standing = row.modelHolds?.[model];
  return standing && standing.resetsAt > now ? { ...standing } : undefined;
}

/** The held models whose reset has passed. */
function lapsedHolds(row: Row, now: number): string[] {
  return Object.entries(row.modelHolds ?? {})
    .filter(([, hold]) => hold.resetsAt <= now)
    .map(([model]) => model);
}

/**
 * A reading showed this much of the account's usage credits left (0 while
 * they are spent or switched off). A hold observed against fewer ends:
 * credits were added. A lower reading is the sensor catching up with the
 * refusal, so the hold keeps it. Answers the models whose hold ends, and
 * whether the row changed.
 */
function creditsRose(row: Row, creditsLeft: number): { ended: string[]; changed: boolean } {
  const holds = row.modelHolds;
  if (!holds) return { ended: [], changed: false };
  const ended: string[] = [];
  let changed = false;
  const next: Record<string, ModelHold> = {};
  for (const [model, hold] of Object.entries(holds)) {
    if (hold.creditsLeft !== undefined && creditsLeft > hold.creditsLeft) {
      ended.push(model);
      continue;
    }
    if (hold.creditsLeft === undefined || creditsLeft < hold.creditsLeft) changed = true;
    next[model] = { ...hold, creditsLeft: Math.min(creditsLeft, hold.creditsLeft ?? creditsLeft) };
  }
  if (ended.length > 0) changed = true;
  if (!changed) return { ended, changed };
  if (Object.keys(next).length > 0) row.modelHolds = next;
  else delete row.modelHolds;
  return { ended, changed };
}

/** End the named holds, or every one. Answers whether any ended. */
function endHolds(row: Row, models?: readonly string[]): boolean {
  if (!row.modelHolds) return false;
  const kept = Object.entries(row.modelHolds).filter(
    ([model]) => models !== undefined && !models.includes(model),
  );
  if (kept.length === Object.keys(row.modelHolds).length) return false;
  if (kept.length > 0) row.modelHolds = Object.fromEntries(kept);
  else delete row.modelHolds;
  return true;
}

/** Where the book reads and saves the account rows (the vault, their one writer). */
export type ModelHoldRows = {
  row(accountId: string): Row | undefined;
  save(): void;
  /** A hold began or ended: serveability listeners hear it (`AccountVault.onCutOffChange`). */
  changed(accountId: string): void;
  now(): number;
};

/** The vault's model holds, over its rows. */
export class ModelHoldBook {
  constructor(private readonly rows: ModelHoldRows) {}

  /** Hold `model` on the account until `resetsAt` (`holdModel`). */
  hold(
    accountId: string,
    model: string,
    hold: { resetsAt: number; creditsLeft?: number; limit?: string },
  ): void {
    const row = this.rows.row(accountId);
    if (!row) return;
    const held = holdModel(row, model, hold, this.rows.now());
    if (held.changed) this.rows.save();
    if (held.began) this.rows.changed(accountId);
  }

  /** The hold standing on one model of the account, until its reset. */
  held(accountId: string, model: string): ModelHold | undefined {
    const row = this.rows.row(accountId);
    if (!row) return undefined;
    const lapsed = lapsedHolds(row, this.rows.now());
    if (lapsed.length > 0) this.end(accountId, lapsed);
    return standingHold(row, model, this.rows.now());
  }

  /** Every hold standing on the account, until its reset, as its row reports them. */
  standing(
    accountId: string,
  ): { model: string; since: number; resetsAt: number; limit?: string }[] {
    const row = this.rows.row(accountId);
    const now = this.rows.now();
    return Object.entries(row?.modelHolds ?? {})
      .filter(([, hold]) => hold.resetsAt > now)
      .map(([model, hold]) => ({
        model,
        since: hold.since,
        resetsAt: hold.resetsAt,
        ...(hold.limit !== undefined ? { limit: hold.limit } : {}),
      }));
  }

  /** A reading showed this much usage credits left (`creditsRose`); answers whether a hold ended. */
  noteCreditsLeft(accountId: string, creditsLeft: number): boolean {
    const row = this.rows.row(accountId);
    if (!row) return false;
    const rose = creditsRose(row, creditsLeft);
    if (rose.changed) this.rows.save();
    if (rose.ended.length > 0) this.rows.changed(accountId);
    return rose.ended.length > 0;
  }

  /** End the named holds on the account, or every one. */
  end(accountId: string, models?: readonly string[]): void {
    const row = this.rows.row(accountId);
    if (!row) return;
    let changed = endHolds(row, models);
    const route = row.routeHolds;
    if (route) {
      const kept = Object.entries(route).filter(
        ([model]) => models !== undefined && !models.includes(model),
      );
      if (kept.length !== Object.keys(route).length) {
        if (kept.length > 0) row.routeHolds = Object.fromEntries(kept);
        else delete row.routeHolds;
        changed = true;
      }
    }
    if (models === undefined && row.accountHold) {
      delete row.accountHold;
      changed = true;
    }
    if (!changed) return;
    this.rows.save();
    this.rows.changed(accountId);
  }

  /** Record one provider failure on a model (the shared breaker). */
  recordFailure(
    accountId: string,
    failure: RouteFailure,
    random: () => number = Math.random,
  ): { opened: "model" | "account" | null; until?: number } {
    const row = this.rows.row(accountId);
    if (!row) return { opened: null };
    const result = routeFailure(row, failure, this.rows.now(), random);
    if (result.changed) this.rows.save();
    if (result.opened !== null) this.rows.changed(accountId);
    return { opened: result.opened, until: result.until };
  }

  /** An answered turn on the account and model clears its hold and strikes early. */
  answered(accountId: string, model: string): void {
    const row = this.rows.row(accountId);
    if (!row || !routeAnswered(row, model)) return;
    this.rows.save();
    this.rows.changed(accountId);
  }

  /** Lease the one half-open probe attempt on a lapsed hold. */
  probe(accountId: string, model: string): boolean {
    const row = this.rows.row(accountId);
    if (!row || !leaseProbe(row, model, this.rows.now())) return false;
    this.rows.save();
    return true;
  }

  /**
   * The half-open probe fence at a turn attempt: after a rate-limit hold
   * lapses, one attempt on the account and model goes through until its lease
   * ends or an answer clears the hold; the other lanes wait at the lease's end.
   */
  probeGate(accountId: string, model: string): { ok: true } | { ok: false; until: number } {
    const row = this.rows.row(accountId);
    if (!row) return { ok: true };
    const now = this.rows.now();
    const hold = row.routeHolds?.[model];
    if (!hold) return { ok: true };
    const open = hold.reason === "deprecated" || hold.strikes >= ROUTE_FAILURE_STRIKES;
    if (!open) return { ok: true };
    if (hold.until > now || hold.reason === "deprecated") return { ok: false, until: hold.until };
    if (hold.probeUntil !== undefined && hold.probeUntil > now)
      return { ok: false, until: hold.probeUntil };
    row.routeHolds = {
      ...row.routeHolds,
      [model]: { ...hold, probeUntil: now + PROBE_LEASE_MS },
    };
    this.rows.save();
    return { ok: true };
  }

  /** The route hold standing on one model of the account. */
  routeHeld(accountId: string, model: string): RouteHold | undefined {
    const row = this.rows.row(accountId);
    return row ? routeStanding(row, model, this.rows.now()) : undefined;
  }

  /** Every model of the account held now: a spent allowance or the shared breaker's route hold. */
  heldModels(accountId: string): string[] {
    return [
      ...new Set([
        ...this.standing(accountId).map((hold) => hold.model),
        ...this.routeHeldModels(accountId),
      ]),
    ];
  }

  /** The model ids of the account the shared breaker holds now (or quarantines as deprecated). */
  routeHeldModels(accountId: string): string[] {
    const row = this.rows.row(accountId);
    if (!row) return [];
    const now = this.rows.now();
    return Object.entries(row.routeHolds ?? {})
      .filter(
        ([, hold]) =>
          hold.reason === "deprecated" ||
          (hold.until > now && hold.strikes >= ROUTE_FAILURE_STRIKES),
      )
      .map(([model]) => model);
  }

  /** The account-wide hold standing now. */
  accountHeld(accountId: string): AccountHold | undefined {
    const row = this.rows.row(accountId);
    return row ? accountStanding(row, this.rows.now()) : undefined;
  }

  /** Hold the whole account (a typed quota cut-off or an external allowance). */
  holdAccount(accountId: string, hold: { reason: RouteHoldReason; resetsAt?: number }): void {
    const row = this.rows.row(accountId);
    if (!row) return;
    const now = this.rows.now();
    const standing = accountStanding(row, now);
    if (standing && standing.reason === hold.reason && standing.resetsAt === hold.resetsAt) return;
    row.accountHold = {
      reason: hold.reason,
      since: standing?.since ?? now,
      ...(hold.resetsAt !== undefined ? { resetsAt: hold.resetsAt } : {}),
    };
    this.rows.save();
    this.rows.changed(accountId);
  }

  /** End the account-wide hold. */
  clearAccount(accountId: string): void {
    const row = this.rows.row(accountId);
    if (!row?.accountHold) return;
    delete row.accountHold;
    this.rows.save();
    this.rows.changed(accountId);
  }

  /** A catalog refresh that still lists a deprecated model retires its quarantine. */
  retireDeprecated(accountId: string, model?: string): void {
    const row = this.rows.row(accountId);
    if (!row?.routeHolds) return;
    const kept = Object.entries(row.routeHolds).filter(
      ([id, hold]) => hold.reason !== "deprecated" || (model !== undefined && id !== model),
    );
    if (kept.length === Object.keys(row.routeHolds).length) return;
    if (kept.length > 0) row.routeHolds = Object.fromEntries(kept);
    else delete row.routeHolds;
    this.rows.save();
    this.rows.changed(accountId);
  }
}
