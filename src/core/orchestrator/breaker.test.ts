/**
 * The shared breaker (upstream issue #3699): three rate-limit failures on one account and
 * model in ten minutes open its hold, Retry-After sets the wait and caps at
 * sixty minutes, a typed quota cut-off or two rate-limited models hold the
 * whole account, a lapsed hold admits one half-open probe, an answer clears
 * the hold early, 410 ModelDeprecated quarantines the model at once, the hold
 * survives a restart, and a lane waits until the hold ends.
 */
import { describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { BreakerVault } from "../pi/breakerVault";
import {
  ModelHoldBook as Book,
  breakerFailureReason,
  DEPRECATED_HOLD_UNTIL,
  type ModelHoldBook,
  PROBE_LEASE_MS,
  RETRY_AFTER_CAP_MS,
  ROUTE_FAILURE_STRIKES,
  type RouteFailure,
  type Row,
} from "../pi/modelHolds";
import { InboxStore } from "../storage/inboxStore";

const START = 1_800_000_000_000;
const HALF = () => 0.5; // zero jitter: the ramp's base wait

function setup(rows: Record<string, Row> = {}, clock = { now: START }) {
  let saves = 0;
  const changes: string[] = [];
  const book: ModelHoldBook = new Book({
    row: (accountId) => rows[accountId],
    save: () => {
      saves += 1;
    },
    changed: (accountId) => changes.push(accountId),
    now: () => clock.now,
  });
  return { book, rows, clock, changes, saves: () => saves };
}

const rateLimit = (model: string, extra: Partial<RouteFailure> = {}): RouteFailure => ({
  model,
  reason: "rate_limit",
  evidence: "status 429",
  status: 429,
  ...extra,
});

describe("shared breaker", () => {
  it("opens a model hold only on the third rate-limit failure in ten minutes", () => {
    // Intent: upstream issue #3699, three strikes per account and model in a ten-minute window.
    const { book, rows } = setup({ acct_a: {} });
    expect(book.recordFailure("acct_a", rateLimit("model-a"), HALF).opened).toBeNull();
    expect(book.routeHeld("acct_a", "model-a")).toBeUndefined();
    expect(book.recordFailure("acct_a", rateLimit("model-a"), HALF).opened).toBeNull();
    expect(book.routeHeld("acct_a", "model-a")).toBeUndefined();
    const opened = book.recordFailure("acct_a", rateLimit("model-a"), HALF);
    expect(opened.opened).toBe("model");
    expect(opened.until).toBe(START + 60_000);
    const hold = book.routeHeld("acct_a", "model-a");
    expect(hold).toMatchObject({
      reason: "rate_limit",
      strikes: ROUTE_FAILURE_STRIKES,
      until: START + 60_000,
      evidence: "status 429",
    });
    expect(rows.acct_a?.routeHolds?.["model-a"]?.strikes).toBe(3);
  });

  it("takes the wait from Retry-After, caps it at sixty minutes, and lets a longer 429 re-open it", () => {
    // Intent: upstream issue #3699, Retry-After sets the cooldown capped at one hour; a later 429 extends it.
    const { book, clock } = setup({ acct_a: {} });
    const fail = (retryAfterMs?: number) =>
      book.recordFailure("acct_a", rateLimit("model-a", { retryAfterMs }), HALF);
    fail(300_000);
    fail(300_000);
    expect(fail(300_000).until).toBe(START + 300_000);
    expect(book.routeHeld("acct_a", "model-a")?.until).toBe(START + 300_000);
    // A longer Retry-After while the hold stands moves its end, up to the cap.
    clock.now = START + 10_000;
    expect(fail(7_200_000).until).toBe(START + 10_000 + RETRY_AFTER_CAP_MS);
    expect(book.routeHeld("acct_a", "model-a")?.until).toBe(START + 10_000 + RETRY_AFTER_CAP_MS);
    // A shorter Retry-After never shortens a standing hold.
    expect(fail(60_000).until).toBe(START + 10_000 + RETRY_AFTER_CAP_MS);
  });

  it("holds the whole account on a typed quota cut-off until its reset", () => {
    // Intent: upstream issue #3699, a typed quota cut-off holds the whole account until resetsAt.
    const { book, rows } = setup({ acct_a: {} });
    book.holdAccount("acct_a", { reason: "quota", resetsAt: START + 20 * 60_000 });
    expect(book.accountHeld("acct_a")).toMatchObject({
      reason: "quota",
      resetsAt: START + 20 * 60_000,
    });
    // Any model of the account is held while the account hold stands.
    expect(rows.acct_a?.accountHold?.reason).toBe("quota");
    expect(book.recordFailure("acct_a", rateLimit("model-a"), HALF).opened).toBe("account");
    expect(book.routeHeld("acct_a", "model-a")).toBeUndefined();
    book.clearAccount("acct_a");
    expect(book.accountHeld("acct_a")).toBeUndefined();
  });

  it("rolls up to an account hold when two models of one account are rate-limited in ten minutes", () => {
    // Intent: upstream issue #3699, two rate-limited models in one window hold the whole account.
    const { book } = setup({ acct_a: {} });
    for (let i = 0; i < 3; i += 1) book.recordFailure("acct_a", rateLimit("model-a"), HALF);
    expect(book.routeHeld("acct_a", "model-a")).toBeDefined();
    expect(book.accountHeld("acct_a")).toBeUndefined();
    for (let i = 0; i < 2; i += 1) book.recordFailure("acct_a", rateLimit("model-b"), HALF);
    expect(book.accountHeld("acct_a")).toBeUndefined();
    const third = book.recordFailure("acct_a", rateLimit("model-b"), HALF);
    expect(third.opened).toBe("account");
    expect(book.accountHeld("acct_a")).toMatchObject({ reason: "rate_limit" });
    expect(book.routeHeldModels("acct_a")).toEqual(expect.arrayContaining(["model-a", "model-b"]));
  });

  it("admits exactly one half-open probe on a lapsed hold", () => {
    // Intent: upstream issue #3699, one probe per held key after its cooldown; failure ramps the wait.
    const { book, clock } = setup({ acct_a: {} }, { now: START });
    for (let i = 0; i < 3; i += 1) book.recordFailure("acct_a", rateLimit("model-a"), HALF);
    // Still held: no probe.
    expect(book.probe("acct_a", "model-a")).toBe(false);
    clock.now = START + 60_000;
    expect(book.routeHeld("acct_a", "model-a")).toBeUndefined();
    // First caller leases the probe; a second caller gets none while the lease stands.
    expect(book.probe("acct_a", "model-a")).toBe(true);
    expect(book.probe("acct_a", "model-a")).toBe(false);
    // The probe failed: the next wait is the second rung (five minutes).
    const next = book.recordFailure("acct_a", rateLimit("model-a"), HALF);
    expect(next.opened).toBe("model");
    expect(book.routeHeld("acct_a", "model-a")?.strikes).toBe(4);
    expect(next.until).toBeGreaterThan(clock.now + 60_000);
    clock.now = next.until ?? 0;
    expect(book.probe("acct_a", "model-a")).toBe(true);
  });

  it("clears the hold and its strikes early when the model answers", () => {
    // Intent: upstream issue #3699, an answered turn clears the hold on that account and model.
    const { book, clock, changes } = setup({ acct_a: {} });
    for (let i = 0; i < 3; i += 1) book.recordFailure("acct_a", rateLimit("model-a"), HALF);
    expect(book.routeHeld("acct_a", "model-a")).toBeDefined();
    expect(changes.length).toBeGreaterThan(0);
    book.answered("acct_a", "model-a");
    expect(book.routeHeld("acct_a", "model-a")).toBeUndefined();
    expect(book.probe("acct_a", "model-a")).toBe(false);
    // Strikes start over: one new failure is not a hold.
    clock.now = START + 1_000;
    expect(book.recordFailure("acct_a", rateLimit("model-a"), HALF).opened).toBeNull();
  });

  it("ends route and account holds only on a full clear, never with a named usage hold", () => {
    // Intent: upstream issue #3699, a usage hold's cleanup clears only usage holds; a standing route or account hold lasts its wait.
    const { book } = setup({ acct_a: {} });
    for (let i = 0; i < 3; i += 1) book.recordFailure("acct_a", rateLimit("model-a"), HALF);
    book.hold("acct_a", "model-a", { resetsAt: START + 600_000 });
    book.holdAccount("acct_a", { reason: "quota", resetsAt: START + 20 * 60_000 });
    book.end("acct_a", ["model-a"]);
    expect(book.held("acct_a", "model-a")).toBeUndefined();
    expect(book.routeHeld("acct_a", "model-a")).toMatchObject({
      reason: "rate_limit",
      until: START + 60_000,
    });
    expect(book.accountHeld("acct_a")).toMatchObject({ reason: "quota" });
    book.end("acct_a");
    expect(book.routeHeld("acct_a", "model-a")).toBeUndefined();
    expect(book.accountHeld("acct_a")).toBeUndefined();
  });

  it("quarantines a model at once on 410 ModelDeprecated without deleting anything", () => {
    // Intent: upstream issue #3699, a 410 ModelDeprecated holds the model immediately.
    const { book } = setup({ acct_a: {} });
    const opened = book.recordFailure(
      "acct_a",
      {
        model: "muse-ember-1.1-free",
        reason: "deprecated",
        evidence: "410 ModelDeprecated",
        status: 410,
      },
      HALF,
    );
    expect(opened.opened).toBe("model");
    expect(opened.until).toBe(DEPRECATED_HOLD_UNTIL);
    expect(book.routeHeld("acct_a", "muse-ember-1.1-free")).toMatchObject({
      reason: "deprecated",
      strikes: 1,
    });
    expect(book.routeHeldModels("acct_a")).toContain("muse-ember-1.1-free");
  });

  it("keeps a hold across a restart (serialized row read back)", () => {
    // Intent: upstream issue #3699, the hold persists on the account row across app restarts.
    const first = setup({ acct_a: {} });
    for (let i = 0; i < 3; i += 1) first.book.recordFailure("acct_a", rateLimit("model-a"), HALF);
    const saved = JSON.parse(JSON.stringify(first.rows)) as Record<string, Row>;
    const restarted = setup(saved, { now: START + 30_000 });
    expect(restarted.book.routeHeld("acct_a", "model-a")).toMatchObject({
      reason: "rate_limit",
      until: START + 60_000,
    });
  });

  it("makes a lane wait until the hold ends, not for the lane backoff", () => {
    // Intent: upstream issue #3699, lane next_attempt_at is the hold's until.
    const db = freshDatabase();
    let now = START;
    const inbox = new InboxStore(db, { now: () => now });
    const id = inbox.enqueue("crew:lane-a", "guidance");
    const holdUntil = START + 300_000;
    inbox.holds.releaseAfterProviderFailure([id], { dueAt: holdUntil });
    const row = db.prepare("SELECT next_attempt_at, failures FROM inbox WHERE id = ?").get(id) as {
      next_attempt_at: number;
      failures: number;
    };
    expect(row.failures).toBe(1);
    expect(row.next_attempt_at).toBe(holdUntil);
    // The normal lane backoff is far shorter (90s), so this is the hold's wait.
    now = START;
    const other = inbox.enqueue("crew:lane-b", "guidance");
    inbox.holds.releaseAfterProviderFailure([other]);
    const backoff = db.prepare("SELECT next_attempt_at FROM inbox WHERE id = ?").get(other) as {
      next_attempt_at: number;
    };
    expect(backoff.next_attempt_at).toBe(START + 90_000);
    expect(row.next_attempt_at).toBeGreaterThan(backoff.next_attempt_at);
  });

  it("does not roll up the account from one opened hold plus one stray strike (R10)", () => {
    // Intent: upstream issue #3699, two models must both open for the 300s hold to hold the whole account.
    const { book } = setup({ acct_a: {} });
    for (let i = 0; i < 3; i += 1) book.recordFailure("acct_a", rateLimit("model-a"), HALF);
    expect(book.routeHeld("acct_a", "model-a")).toBeDefined();
    book.recordFailure("acct_a", rateLimit("model-b"), HALF);
    expect(book.accountHeld("acct_a")).toBeUndefined();
  });

  it("fences a lapsed hold with one probe lease and keeps a 410 quarantined until retirement", () => {
    // Intent: upstream issue #3699, no lane releases before until except the single half-open probe,
    // and a 410 quarantine lifts only on a catalog refresh still listing the model.
    const { book, clock } = setup({ acct_a: {} }, { now: START });
    for (let i = 0; i < 3; i += 1) book.recordFailure("acct_a", rateLimit("model-a"), HALF);
    expect(book.probeGate("acct_a", "model-a")).toEqual({ ok: false, until: START + 60_000 });
    clock.now = START + 60_000;
    expect(book.probeGate("acct_a", "model-a")).toEqual({ ok: true });
    expect(book.probeGate("acct_a", "model-a")).toEqual({
      ok: false,
      until: START + 60_000 + PROBE_LEASE_MS,
    });
    clock.now = START + 60_000 + PROBE_LEASE_MS;
    expect(book.probeGate("acct_a", "model-a")).toEqual({ ok: true });

    const { book: quarantined } = setup({ acct_a: {} });
    quarantined.recordFailure(
      "acct_a",
      {
        model: "muse-ember-1.1-free",
        reason: "deprecated",
        evidence: "410 ModelDeprecated",
        status: 410,
      },
      HALF,
    );
    expect(quarantined.probeGate("acct_a", "muse-ember-1.1-free")).toEqual({
      ok: false,
      until: DEPRECATED_HOLD_UNTIL,
    });
    const vault = new BreakerVault({
      modelHolds: quarantined,
      availableModelsByAccount: () => [
        { accountId: "acct_a", models: [{ id: "muse-ember-1.1-free" }] },
      ],
    });
    vault.retireListedDeprecated();
    expect(quarantined.routeHeld("acct_a", "muse-ember-1.1-free")).toBeUndefined();
    expect(quarantined.probeGate("acct_a", "muse-ember-1.1-free")).toEqual({ ok: true });
  });

  it("classifies only typed 410/429 or provider rate-limit and deprecation words", () => {
    // Intent: upstream issue #3699, a rate-limit or deprecation failure feeds the breaker; noise does not.
    expect(breakerFailureReason("410 ModelDeprecated", 410)).toBe("deprecated");
    expect(breakerFailureReason("model no longer available", 410)).toBe("deprecated");
    expect(breakerFailureReason("429 Too Many Requests", 429)).toBe("rate_limit");
    expect(breakerFailureReason("rate limit exceeded")).toBe("rate_limit");
    expect(breakerFailureReason("model is deprecated")).toBe("deprecated");
    expect(breakerFailureReason("ModelDeprecated")).toBe("deprecated");
    expect(breakerFailureReason("410 ModelDeprecated")).toBe("deprecated");
    expect(
      breakerFailureReason("the model parameter is deprecated, use model_id instead"),
    ).toBeUndefined();
    expect(
      breakerFailureReason("the model parameter is deprecated, use model_id instead", 400),
    ).toBeUndefined();
    expect(breakerFailureReason("deprecated model parameter")).toBeUndefined();
    expect(breakerFailureReason("model not found", 404)).toBeUndefined();
    expect(breakerFailureReason("a plain server error", 500)).toBeUndefined();
    // A deprecated word alone without 410 or a model-deprecation shape stays noise.
    expect(breakerFailureReason("the old endpoint said deprecated")).toBeUndefined();
  });
});
