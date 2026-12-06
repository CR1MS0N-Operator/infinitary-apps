// The first mate's own move when its account runs out (INF-8296's approved
// plan, the captain's words: "it should be based on an account actually
// running out", "personal vs work are separate still").
import type { CutOff } from "@shared/authFailure";
import { describe, expect, it, vi } from "vitest";
import {
  type FlagshipAccount,
  notes,
  setupWithFlagship,
} from "../../../tests/helpers/firstmateFlagship";
import { type FakeSession, fakeClockEachTest, tick } from "../../../tests/helpers/firstmateHarness";
import { FIRSTMATE_RECIPIENT } from "../storage/inboxStore";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);
fakeClockEachTest();

const HOUR = 60 * 60_000;

async function cutOffTurn(session: FakeSession, cutOff: CutOff): Promise<void> {
  session.emit({ type: "turn_failed", taskId: "firstmate", error: "usage limit", cutOff });
  session.emit({ type: "turn_end", taskId: "firstmate" });
  session.emit({ type: "turn_closed" });
  session.resolveNextPrompt();
  await tick();
}

describe("the first mate's move when its account runs out mid-turn", () => {
  // The plan's reproduction: before this change the wake the cut-off turn
  // read waited for the spent account's reset on the new account.
  it("moves to the sibling by itself and serves the wake the cut-off turn read", async () => {
    const t = setupWithFlagship({
      accounts: [
        { id: "acct_a", providerId: "openai-codex", label: "Personal", enabled: true },
        { id: "acct_b", providerId: "openai-codex", label: "Personal 2", enabled: true },
      ],
    });
    t.setHeadroom("acct_a", 60);
    t.setHeadroom("acct_b", 40);
    await t.agent.converse("first");
    const seat = t.sessions[0] as FakeSession;
    seat.emitTurnEnd("Hi.");
    seat.resolveNextPrompt();
    await tick();
    t.agent.notifyOp(
      { facts: { kind: "scheduled", prompt: "check the build", catchUp: false } },
      "scheduled",
    );
    await tick();
    await cutOffTurn(seat, { class: "no_headroom", resetsAt: Date.now() + 5 * HOUR });
    await tick();
    expect(t.agent.boundAccount()).toBe("acct_b");
    // The note follows the new session's opening, which the fake clock does not drive.
    await vi.waitFor(() =>
      expect(notes(t.events)).toContain(
        "Your first mate moved to Personal 2 - Personal has used up its allowance (resets Fri).",
      ),
    );
    vi.setSystemTime(Date.now() + 20 * 60_000);
    t.agent.pokeInbox();
    await tick();
    const moved = t.sessions[1] as FakeSession;
    expect(moved.prompts.some((p) => p.includes("check the build"))).toBe(true);
    expect(t.inbox.allFor(FIRSTMATE_RECIPIENT)).toHaveLength(0);
  });
});

/** A small deterministic generator (mulberry32): the same seed gives the same runs. */
function generator(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    chance: (p: number) => next() < p,
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T,
  };
}

const USE_ONS = [undefined, undefined, ["proj_a"]] as const;
const READINGS = [undefined, 5, 20, 45, 70, 95] as const;

/**
 * Whether an account could serve at this moment, from the test's own facts
 * only - the cut-off turns it sent and not yet reset, and its readings -
 * never from the cut-off the seat under test recorded.
 */
function serves(id: string, spent: ReadonlySet<string>, reading: number | undefined): boolean {
  return !spent.has(id) && reading !== 0;
}

// The plan's rules R1-R4, checked over generated runs of the real seat:
// readings, cut-off turns and resets on two to four accounts, some limited
// to a project by Use on.
describe("the first mate's automatic moves, over generated runs", () => {
  const SEED = 8296;
  const RUNS = 60;
  const STEPS = 8;

  it(`moves only off an account that stopped serving, never onto one limited by Use on, once per run-out, and serves at once (seed ${SEED}, ${RUNS} runs)`, async () => {
    const random = generator(SEED);
    let hops = 0;
    for (let run = 0; run < RUNS; run += 1) {
      const count = 2 + Math.floor(random.pick([0, 1, 2]));
      const accounts: FlagshipAccount[] = Array.from({ length: count }, (_, index) => {
        const useOn = random.pick(USE_ONS);
        return {
          id: `acct_${index}`,
          providerId: "openai-codex",
          label: `Account ${index}`,
          enabled: true,
          ...(useOn ? { useOn: [...useOn] } : {}),
        };
      });
      const byId = (id: string | null | undefined) =>
        accounts.find((account) => account.id === id) as FlagshipAccount;
      const t = setupWithFlagship({ accounts });
      const readings = new Map<string, number | undefined>();
      const read = (id: string, percent: number | undefined) => {
        readings.set(id, percent);
        t.setHeadroom(id, percent);
      };
      for (const account of accounts) read(account.id, random.pick(READINGS) ?? 50);
      await t.agent.converse("first");
      const first = t.sessions[0] as FakeSession;
      first.emitTurnEnd("Hi.");
      first.resolveNextPrompt();
      await tick();
      let bound = t.agent.boundAccount();
      let seated = bound;
      let judged = t.ledger.length;
      let moves = 0;
      // The test's own record of what it did: accounts it cut off and has
      // not reset, and how many run-outs it sent.
      const spent = new Set<string>();
      let runOuts = 0;
      const answered = new Map<FakeSession, number>([[first, first.prompts.length]]);
      for (let step = 0; step < STEPS; step += 1) {
        // Readings change on every account but the seat's, which a
        // spend-priority ranking would leave; a reset clears a cut-off.
        for (const account of accounts) {
          if (account.id === bound) continue;
          if (random.chance(0.5)) read(account.id, random.pick(READINGS));
        }
        if (random.chance(0.25)) {
          const reset = random.pick(accounts);
          reset.cutOff = undefined;
          spent.delete(reset.id);
          read(reset.id, 100);
        }
        t.agent.notifyOp(
          { facts: { kind: "scheduled", prompt: `wake ${run}.${step}`, catchUp: false } },
          "scheduled",
        );
        await tick();
        const session = t.sessions.at(-1) as FakeSession;
        const seen = answered.get(session) ?? 0;
        if (session.prompts.length > seen) {
          answered.set(session, session.prompts.length);
          const leaving = t.agent.boundAccount();
          if (leaving && random.chance(0.4)) {
            read(leaving, 0);
            spent.add(leaving);
            runOuts += 1;
            await cutOffTurn(session, { class: "no_headroom", resetsAt: Date.now() + 5 * HOUR });
          } else {
            session.emitTurnEnd("Done.");
            session.resolveNextPrompt();
            await tick();
          }
        }
        // The next wake's admission is where the seat moves.
        vi.setSystemTime(Date.now() + 20 * 60_000);
        t.agent.pokeInbox();
        await tick();
        const context = `run ${run} step ${step}`;
        // Each automatic move, as the seat's ledger records it.
        for (const row of t.ledger.slice(judged)) {
          if (row.reasons[0] === "seat rebound" && row.accountId) {
            moves += 1;
            const landed = byId(row.accountId);
            // R2: the seat, tied to no project, never moves by itself onto
            // an account whose Use on is Selected projects
            // (docs/subscriptions-tab.md, "Use on").
            expect(landed.useOn, `${context}: ${seated} -> ${row.accountId}`).toBeUndefined();
          }
          if (row.accountId) seated = row.accountId;
        }
        judged = t.ledger.length;
        const now = t.agent.boundAccount();
        if (now !== bound && bound !== undefined && now !== undefined) {
          // R1: it moved only off an account that could not serve.
          expect(serves(bound, spent, readings.get(bound)), context).toBe(false);
          // R4: nothing for the first mate waits for the old account's
          // reset - while the account it moved to still serves; one that ran
          // out in turn holds the rows for its own reset.
          if (serves(now, spent, readings.get(now)))
            for (const row of t.inbox.allFor(FIRSTMATE_RECIPIENT))
              expect(row.nextAttemptAt ?? 0, context).toBeLessThanOrEqual(Date.now() + HOUR);
        }
        // R3: automatic moves never outnumber the run-outs that caused them.
        expect(moves, context).toBeLessThanOrEqual(runOuts);
        bound = now;
      }
      hops += moves;
      await t.agent.dispose();
    }
    // The runs reach the move they judge, not only quiet seats.
    expect(hops).toBeGreaterThan(RUNS / 2);
  }, 120_000);
});
