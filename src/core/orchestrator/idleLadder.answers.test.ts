import type { Card } from "@shared/cards";
import { describe, expect, it, vi } from "vitest";
import {
  askedOn,
  endTurn,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
} from "../../../tests/helpers/crewHarness";
import {
  idleLadderHarness,
  settle,
  wakesThroughInbox,
} from "../../../tests/helpers/idleLadderHarness";

// What the product spawns runs at this run's own priority, as in the idle
// ladder's other files (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

// A finished answer's report wakes the first mate once per task, not once
// per reply (INF-731), and an open decision keeps it on the captain's turn
// (docs/report-sort.md rows 1f and 1).
describe("a finished answer's one wake (INF-8358)", () => {
  const { clockedSetup } = idleLadderHarness();

  // INF-8358's review: an open decision keeps a finished report on row 1
  // with no wake, so its receipt promises no read by the first mate.
  it("a finished report beside its own open decision wakes nobody and its receipt promises no read (INF-731, INF-8358)", async () => {
    const crewmate = fakeCrewmate();
    const { supervisor, ops, sorts, specs } = wakesThroughInbox(clockedSetup(crewmate));
    const { taskId } = await supervisor.intake.commission({
      title: "Release",
      intent: intentOf("cut the release"),
    });
    await settle();
    specs[0]?.onCard?.({
      title: "Publish version 1.2?",
      body: "<p>Version 1.2 is built and ready to publish.</p>",
      actions: [
        { id: "publish", label: "Publish", default: true },
        { id: "wait", label: "Not now" },
      ],
    });
    await settle();
    const opsBefore = ops.length;
    const receipt = specs[0]?.onReport?.("Version 1.2 is ready to publish.", undefined, {
      finished: true,
    });
    expect(receipt).toContain("finished does not close your task while it is up");
    expect(receipt).not.toContain("the first mate reads a finish once");
    await endTurn(crewmate, taskId);
    expect(sorts.at(-1)).toEqual({ taskId, verdict: "routine", rule: "captain-card" });
    expect(ops.slice(opsBefore)).toEqual([]);
  });

  // INF-8358's review: a saved answer waits for Done on every report, so
  // its once-per-task wake (INF-731) must hold for later reports that do
  // not repeat finished, too.
  it("a saved answer wakes the first mate once, and later reports under it wake nobody (INF-731, INF-8358)", async () => {
    const crewmate = fakeCrewmate();
    const { supervisor, ops, sorts, specs, tasks } = wakesThroughInbox(clockedSetup(crewmate));
    const { taskId } = await supervisor.intake.commission({
      title: "Release check",
      intent: { ...intentOf("check the release page"), constraints: [{ kind: "read-only" }] },
    });
    await settle();
    expect(tasks.get(taskId)?.shape).toMatchObject({ deliverable: "answer" });
    specs[0]?.onCard?.({
      title: "The release page lists 1.2",
      body: "<p>The release page lists version 1.2 with its date.</p>",
      actions: [],
      answering: true,
    });
    await settle();
    specs[0]?.onReport?.("The release page lists 1.2.", undefined, { finished: true });
    await endTurn(crewmate, taskId);
    const note = supervisor.cards.answerNoteForTask(taskId) as Card;
    expect(note).toBeDefined();
    expect(sorts.at(-1)).toEqual({ taskId, verdict: "captain", rule: "answer-up" });
    const answerWakes = () =>
      ops.filter((line) => line.includes("saved answer waits for the captain's Done"));
    expect(answerWakes()).toHaveLength(1);

    for (const [question, answer] of [
      ["which date?", "It lists October 20."],
      ["is the link right?", "The link opens the 1.2 page."],
    ]) {
      supervisor.cardActions.replyToCard(note.id, question as string);
      await settle();
      specs[0]?.onReply?.({
        cardId: note.id,
        text: answer as string,
        answersMessage: askedOn(supervisor, note.id),
      });
      specs[0]?.onReport?.(answer as string);
      await endTurn(crewmate, taskId);
      expect(sorts.at(-1)).toEqual({ taskId, verdict: "routine", rule: "captain-card" });
    }
    expect(answerWakes()).toHaveLength(1);
  });
});
