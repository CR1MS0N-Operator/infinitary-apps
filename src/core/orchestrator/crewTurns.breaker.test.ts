/**
 * Crew turns and the shared breaker (upstream issue #3699): a provider's 429
 * or 410 is counted on the account and model that served the turn, the lane
 * waits until the hold ends instead of retrying now, and a lane that reaches
 * a held probe lease waits for the probe instead of starting a second attempt.
 */
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { DEPRECATED_HOLD_UNTIL } from "../pi/modelHolds";
import { inboxBackoffMs } from "../storage/laneHolds";

fakeCrewTimersEachTest();

const MODEL = { provider: "openai-codex", id: "gpt-6.1-sol" };

type Failure = {
  model: string;
  reason: "rate_limit" | "deprecated" | "quota" | "server";
  evidence: string;
  retryAfterMs?: number;
  resetsAt?: number;
  status?: number;
};

function setupOnAccount() {
  const crewmate = fakeCrewmate({ model: MODEL });
  const recorded: { accountId: string; failure: Failure }[] = [];
  const outcome: {
    next: { opened: "model" | "account" | null; until?: number };
    gate: { ok: true } | { ok: false; until: number };
  } = {
    next: { opened: "model" },
    gate: { ok: true },
  };
  const harness = setup(crewmate, {
    routedModel: MODEL,
    accounts: {
      selectForSpawn: () => "acct_codex",
      reselectForResume: () => ({ changed: false }),
      labelOf: () => undefined,
    },
    serveability: {
      cutOff: () => undefined,
      modelHeld: () => undefined,
      providerName: () => "Codex",
      recordFailure: (accountId, failure) => {
        recorded.push({ accountId, failure });
        return outcome.next;
      },
      probeGate: () => outcome.gate,
    },
  });
  return { ...harness, crewmate, recorded, outcome };
}

describe("crew turns with the shared breaker", () => {
  it("records a 429 on the served account and model and waits the lane until the hold ends", async () => {
    const { supervisor, crewmate, tasks, inbox, recorded, outcome } = setupOnAccount();
    const { taskId } = await supervisor.intake.commission({
      title: "Watch the deploy",
      intent: intentOf("watch the deploy"),
    });
    await tick();
    expect(tasks.get(taskId)?.accountId).toBe("acct_codex");
    expect(crewmate.promptCalls).toHaveLength(1);
    const failedAt = Date.now();
    const holdEnd = failedAt + 300_000;
    outcome.next = { opened: "model", until: holdEnd };
    crewmate.emit({
      type: "turn_failed",
      taskId,
      error: "429 Too Many Requests",
      retryAfterMs: 300_000,
      status: 429,
    });
    crewmate.emit({ type: "turn_end", taskId });
    crewmate.finishPrompt();
    await tick();

    expect(recorded).toContainEqual({
      accountId: "acct_codex",
      failure: {
        model: MODEL.id,
        reason: "rate_limit",
        evidence: "429 Too Many Requests",
        retryAfterMs: 300_000,
        status: 429,
      },
    });
    const lane = inbox.allFor(taskId);
    expect(lane).toHaveLength(1);
    expect(lane[0]?.nextAttemptAt).toBe(holdEnd);

    // When the hold ends, another lane's probe lease keeps this lane waiting.
    const leaseEnd = holdEnd + 120_000;
    outcome.gate = { ok: false, until: leaseEnd };
    vi.setSystemTime(holdEnd);
    await supervisor.watch.sweepInbox(holdEnd);
    await tick();
    expect(crewmate.promptCalls).toHaveLength(1);
    expect(inbox.allFor(taskId)[0]?.nextAttemptAt).toBe(leaseEnd);
  });

  it("records a 410 as a deprecation hold and waits the lane until the catalog retires it", async () => {
    const { supervisor, crewmate, inbox, recorded, outcome } = setupOnAccount();
    const { taskId } = await supervisor.intake.commission({
      title: "Audit the release",
      intent: intentOf("audit the release"),
    });
    await tick();
    outcome.next = { opened: "model", until: DEPRECATED_HOLD_UNTIL };
    crewmate.emit({
      type: "turn_failed",
      taskId,
      error: "410 ModelDeprecated",
      status: 410,
    });
    crewmate.emit({ type: "turn_end", taskId });
    crewmate.finishPrompt();
    await tick();

    expect(recorded).toContainEqual({
      accountId: "acct_codex",
      failure: {
        model: MODEL.id,
        reason: "deprecated",
        evidence: "410 ModelDeprecated",
        status: 410,
      },
    });
    expect(inbox.allFor(taskId)[0]?.nextAttemptAt).toBe(DEPRECATED_HOLD_UNTIL);
  });

  it("keeps the ordinary backoff and records no hold for a failure that is not a breaker reason", async () => {
    const { supervisor, crewmate, inbox, recorded } = setupOnAccount();
    const { taskId } = await supervisor.intake.commission({
      title: "Check the logs",
      intent: intentOf("check the logs"),
    });
    await tick();
    const failedAt = Date.now();
    crewmate.emit({
      type: "turn_failed",
      taskId,
      error: "upstream 529",
      status: 529,
    });
    crewmate.emit({ type: "turn_end", taskId });
    crewmate.finishPrompt();
    await tick();

    expect(recorded).toEqual([]);
    expect(inbox.allFor(taskId)[0]?.nextAttemptAt).toBe(failedAt + inboxBackoffMs(1));
  });
});
