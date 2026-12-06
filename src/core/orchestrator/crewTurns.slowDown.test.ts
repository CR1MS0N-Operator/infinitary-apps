/**
 * A lane on a model its provider asked to slow down (docs/inbox.md, "A lane
 * on a rate-limited model"): the captain's words of the plan card - "when we
 * are rate-limited either switch the model to continue work or leave it
 * paused and continue with our other work, instead of having all ... of our
 * work getting paused" - are what this file tests, on a real CrewSupervisor
 * and a real hold book over a stand-in account's row.
 *
 * Its two facts: the held model's lane is not attempted until the wait ends
 * and is due then, and a rate limit never makes the lane stuck at its
 * provider. A 400 refusal in the same lane still does, so the exemption is
 * the rate limit's own and not a blanket one.
 */
import { AT_PROVIDER_WORDS, workPostureLabel } from "@shared/workPosture";
import { describe, expect, it } from "vitest";
import { failTurn, idleLadderHarness, settle } from "../../../tests/helpers/idleLadderHarness";
import type { TaskRecord } from "../storage/taskRecords";
import { recentFeed } from "../tasks/taskFeed";
import { ActivityStore } from "../storage/activityStore";
import { SLOW_DOWN_MAX_MS, type SlowDownHoldRows, SlowDownHoldBook } from "../pi/slowDownHolds";
import { STUCK_REFUSAL_LIMIT } from "../storage/inboxStore";
import { fakeCrewmate, fakeCrewTimersEachTest } from "../../../tests/helpers/crewHarness";
import type { AccountAttachment } from "./crewSupervisorOptions";
import type { AccountServeability } from "./idleLadder";

fakeCrewTimersEachTest();

/** The one custom connection's model this harness's crewmates run on. */
const PROVIDER = "custom-test";
const MODEL = "operator-model";
const ACCOUNT = "acct_custom";
const REFUSED = "The server is limiting requests. Try again later.";

describe("a lane on a model its provider asked to slow down", () => {
  const { clock, stopped, sweepWhenDue: sweep } = idleLadderHarness();

  /** A held model on one stand-in account, the vault's rows replaced by one row. */
  function holds() {
    let row: {
      slowDownHolds?: Record<string, { since: number; endsAt: number; refusals: number }>;
    } = {};
    const changed: string[] = [];
    const rows: SlowDownHoldRows = {
      row: () => row,
      save: () => undefined,
      changed: (accountId) => changed.push(accountId),
      now: () => clock.now,
    };
    const book = new SlowDownHoldBook(rows);
    const serveability: AccountServeability = {
      cutOff: () => undefined,
      slowDownHeld: (accountId, model) => book.held(accountId, model),
      providerName: () => "the connection",
    };
    const accounts: AccountAttachment = {
      selectForSpawn: () => ACCOUNT,
      reselectForResume: (_taskId, accountId) => ({
        ...(accountId ? { accountId } : {}),
        changed: false,
      }),
      labelOf: () => "The connection",
    };
    return { book, serveability, accounts, row: () => row, changed };
  }

  /** The task's own feed lines, newest last, as Activity reads them back. */
  function feedOf(harness: Awaited<ReturnType<typeof stopped>>) {
    const key = harness.tasks.get(harness.taskId)?.key;
    return recentFeed(harness.tasks, new ActivityStore(harness.db), 200)
      .filter((line) => line.taskKey === key)
      .map((line) => line.text);
  }

  function statusOf(harness: Awaited<ReturnType<typeof stopped>>) {
    const record = harness.tasks.get(harness.taskId) as TaskRecord;
    return workPostureLabel(harness.supervisor.postures.workPosture(record));
  }

  /** A task on one held model, its account held for a 30-second wait. */
  async function withHeldModel(
    held = true,
  ): Promise<{
    harness: Awaited<ReturnType<typeof stopped>>;
    hold: ReturnType<typeof holds>;
    account: string;
  }> {
    const hold = holds();
    // The session's own model outranks the routing choice on the record
    // (`starts.ts`), and the hold is keyed by the record's model.
    const harness = await stopped(
      {
        accounts: hold.accounts,
        serveability: hold.serveability,
        routedModel: { provider: PROVIDER, id: MODEL },
      },
      fakeCrewmate({ model: { provider: PROVIDER, id: MODEL } }),
    );
    const account = harness.tasks.get(harness.taskId)?.accountId;
    if (!account) throw new Error("The harness's task names no account.");
    if (held) hold.book.hold(account, MODEL, 30_000);
    return { harness, hold, account };
  }

  it("holds the model's lane until the wait ends, then delivers it", async () => {
    const { harness, hold, account } = await withHeldModel();
    const { supervisor, crewmate, taskId, inbox } = harness;
    expect(hold.book.held(account, MODEL)).toMatchObject({ refusals: 1 });
    const prompts = crewmate.promptCalls.length;
    const rows = inbox.allFor(taskId).length;

    await supervisor.steer.steerCrewmate(taskId, "carry on with the handoff");
    await settle();
    // Held: nothing is sent to the held model, and the steer's row is kept.
    expect(crewmate.promptCalls).toHaveLength(prompts);
    expect(inbox.allFor(taskId)).toHaveLength(rows + 1);
    expect(statusOf(harness)).toBe(
      workPostureLabel({
        state: "paused",
        reason: "access",
        hold: { class: "no_headroom", provider: "the connection", model: MODEL, slowDown: true },
      }),
    );

    // The wait ends: the lane goes out on its own, once, with nothing steered.
    clock.now += 30_000;
    supervisor.watch.reconcileIdle(clock.now);
    await supervisor.watch.sweepInbox(clock.now);
    await settle();
    expect(hold.book.held(account, MODEL)).toBeUndefined();
    expect(crewmate.promptCalls).toHaveLength(prompts + 1);
  });

  it("makes the lane due at the wait's end, never at its own retry ladder", async () => {
    // The wait the provider asked for is what the kept row is due at, not
    // the honest retry's 90 seconds (docs/inbox.md, "A lane on a
    // rate-limited model"): with a 10-minute hold the lane is not attempted
    // long after the ladder would have tried again.
    const { harness, hold, account } = await withHeldModel(false);
    const { supervisor, crewmate, taskId, inbox } = harness;
    await supervisor.steer.steerCrewmate(taskId, "carry on with the handoff");
    await settle();
    const prompts = crewmate.promptCalls.length;
    // The turn is refused with a rate limit, and the vault holds the model
    // as the refusal arrives, which is what its release reads.
    hold.book.hold(account, MODEL, SLOW_DOWN_MAX_MS);
    await failTurn(crewmate, taskId, REFUSED);
    const wait = hold.book.held(account, MODEL)?.endsAt ?? 0;
    expect(inbox.allFor(taskId).map((row) => row.nextAttemptAt)).toEqual([wait]);
    // Held at the ladder's own 90 seconds, and still held a minute before its end.
    clock.now = wait - 60_000;
    supervisor.watch.reconcileIdle(clock.now);
    await supervisor.watch.sweepInbox(clock.now);
    await settle();
    expect(crewmate.promptCalls).toHaveLength(prompts);
  });

  it("still makes the lane stuck on the same 400 refusal three times", async () => {
    // The exemption is the rate limit's own: a refusal in the same lane
    // counts as it always did, so nothing about the hold hides a stuck crewmate.
    const { harness } = await withHeldModel(false);
    const { supervisor, crewmate, taskId, inbox } = harness;
    await supervisor.steer.steerCrewmate(taskId, "carry on with the handoff");
    await settle();
    for (let refusal = 1; refusal <= STUCK_REFUSAL_LIMIT; refusal++) {
      if (refusal > 1) {
        clock.now += SLOW_DOWN_MAX_MS;
        await sweep(harness, taskId);
      }
      await failTurn(crewmate, taskId, '{"detail":"Bad Request"}');
    }
    expect(inbox.stuck(taskId)).toMatchObject({ refusals: STUCK_REFUSAL_LIMIT });
    expect(statusOf(harness)).toBe(AT_PROVIDER_WORDS.stuck);
  });
});
