/**
 * The captain's words for the plan part `model-caps` (INA2-23, "Approve and
 * build"): "limit devin ... to a max amount of concurrent workers through
 * that single subscription/api and model ... so that we can still use Devin
 * heavily ... instead of having all devin/swe-2-1 and all of our work getting
 * paused", and the plan's own review note: "It gates every start, and the
 * ready sweep must not deadlock on it."
 *
 * Each case drives a real CrewSupervisor through the crew harness
 * (tests/helpers/crewHarness.ts) on one routed model, and reads the record:
 * a start the cap holds writes the wait and starts nothing, the sweep a
 * turn's end runs starts that task once the seat frees, and a model with no
 * cap is placed exactly as before.
 */

import { placementSnapshotSchema } from "@shared/placement";
import { describe, expect, it } from "vitest";
import {
  endTurn,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { seedTask } from "../tasks/seedTask";
import { CapSeats, turnsOn } from "./modelCapHold";

fakeCrewTimersEachTest();

const MODEL = { provider: "fm-mock", id: "swe-2-1" };
const WORK = intentOf("work");

/** One supervisor whose routes pick `MODEL`, with the cap the case asks for. */
function onModel(cap?: number) {
  return setup(fakeCrewmate({ model: MODEL }), {
    routedModel: MODEL,
    ...(cap === undefined ? {} : { modelCap: () => cap }),
    modelName: () => "Devin",
  });
}

describe("a model at its cap", () => {
  it("holds the second start in words, naming the model and the turns it runs", async () => {
    const { supervisor, tasks, events } = onModel(1);
    const first = await supervisor.intake.commission({ title: "First", intent: WORK });
    await tick();
    expect(tasks.get(first.taskId)?.status).toBe("active");

    const second = await supervisor.intake.commission({ title: "Second", intent: WORK });
    await tick();
    // Nothing was claimed, so it waits, with the cap as its reason.
    expect(tasks.get(second.taskId)?.status).toBe("open");
    expect(tasks.get(second.taskId)?.shape?.placement_wait).toMatchObject({
      kind: "cap",
      words:
        "Waiting: Devin is already running 1 crewmate turn, the most it may run at once, and a running turn is never paused to make room. Existing work stays where it started.",
    });
    // Said once, so a person reads why it waits.
    expect(events).toContainEqual(
      expect.objectContaining({
        type: "firstmate_note",
        taskId: second.taskId,
        text: expect.stringContaining("Devin is already running 1 crewmate turn"),
      }),
    );
    // The turn that filled the seat was never paused to make room.
    expect(tasks.get(first.taskId)?.status).toBe("active");
  });

  it("starts the waiting task once a turn on that model ends, with no click", async () => {
    const crewmate = fakeCrewmate({ model: MODEL });
    const { supervisor, tasks } = setup(crewmate, {
      routedModel: MODEL,
      modelCap: () => 1,
      modelName: () => "Devin",
    });
    const first = await supervisor.intake.commission({ title: "First", intent: WORK });
    await tick();
    const second = await supervisor.intake.commission({ title: "Second", intent: WORK });
    await tick();
    expect(tasks.get(second.taskId)?.status).toBe("open");

    // The turn's end frees the seat and runs the ready sweep, which starts what it held.
    await endTurn(crewmate, first.taskId, "First is done.");
    await tick();
    expect(tasks.get(second.taskId)?.status).toBe("active");
    expect(tasks.get(second.taskId)?.shape?.placement_wait).toBeUndefined();
  });

  it("starts every task as before when the model has no cap", async () => {
    const { supervisor, tasks } = onModel(undefined);
    const first = await supervisor.intake.commission({ title: "First", intent: WORK });
    await tick();
    const second = await supervisor.intake.commission({ title: "Second", intent: WORK });
    await tick();
    expect([first.taskId, second.taskId].map((id) => tasks.get(id)?.status)).toEqual([
      "active",
      "active",
    ]);
    expect(tasks.get(second.taskId)?.shape?.placement_wait).toBeUndefined();
  });

  it("counts a start that has claimed its task before a session exists", async () => {
    // Two starts on one model at its cap could both pass while neither has a
    // runtime to count, so the claim reserves the seat (`CapSeats`).
    const { supervisor, tasks } = onModel(1);
    const claimed = seedTask(tasks, { id: "claimed", title: "Claimed", status: "running" });
    supervisor.starts.capSeats.reserve(claimed.id, MODEL);

    const second = await supervisor.intake.commission({ title: "Second", intent: WORK });
    await tick();
    expect(tasks.get(second.taskId)?.status).toBe("open");
    expect(tasks.get(second.taskId)?.shape?.placement_wait?.kind).toBe("cap");
  });

  it("keeps counting a claimed start whose crewmate exists before its session opens", () => {
    // The ready sweep starts two tasks in one pass, and a start registers its
    // crewmate before it opens the session, so a seat released at registration
    // let both pass a cap of one; the live proof caught it. The reservation
    // stands until the session exists, and a crewmate with no session yet
    // holds its model's seat.
    const held = new CapSeats();
    held.reserve("claimed", MODEL);
    const tasks = new Map([
      ["claimed", { id: "claimed", turn: { busy: true }, session: undefined }],
    ]);
    const seats = turnsOn({ tasks, starts: { capSeats: held } } as never, MODEL, "another");
    expect(seats).toBe(1);
  });

  it("lets a start that fails before it opens a session free its model's seat", async () => {
    // A start reserves its seat when it claims its record, and lets it go at
    // one of two places inside `startTask`. A throw before `startTask`'s own
    // `try` - here a project unregistered while the task waited - reached
    // neither, so the seat stayed held and a model at its cap started nothing
    // again until the app reopened.
    const ctx = onModel(1);
    const { supervisor, tasks, repos } = ctx;
    const { repo } = await repos.setup({ kind: "init", name: "notes" });
    const broken = supervisor.intake.plan({
      title: "Broken",
      intent: WORK,
      repoId: repo.id,
    });
    repos.unregister(repo.id);
    await supervisor.starts.dispatchQueuedTask(broken.id, { ignoreAsk: true });
    await tick();
    expect(supervisor.starts.capSeats.held.size).toBe(0);

    // The model starts work again: the failed start left no seat behind.
    const next = await supervisor.intake.commission({ title: "Next", intent: WORK });
    await tick();
    expect(tasks.get(next.taskId)?.status).toBe("active");
  });

  it("says the cap, not the computer it chose, when a placed task meets the cap", async () => {
    // Automatic committed this computer for the task on an earlier attempt, so
    // the record has a placement; a later attempt meets the cap. Nothing about
    // the computer is pending then, and the note said so wrongly.
    const { supervisor, tasks, events, repos } = onModel(1);
    const { repo } = await repos.setup({ kind: "init", name: "notes" });
    const first = await supervisor.intake.commission({ title: "First", intent: WORK });
    await tick();
    expect(tasks.get(first.taskId)?.status).toBe("active");
    const placed = supervisor.intake.plan({ title: "Placed", intent: WORK, repoId: repo.id });
    tasks.placement.commitPlacement(placed.id, () =>
      placementSnapshotSchema.parse({
        version: 1,
        at: Date.parse("2026-10-25T20:40:00Z"),
        computerId: null,
        computerName: "This computer",
        physicalComputerId: "a".repeat(64),
        orderId: "order-1",
        demand: { cpu: 0.5, memoryBytes: 2 * 1024 ** 3 },
        model: MODEL,
        acceptedFallback: false,
        requirements: { tools: [] },
        candidateCount: 1,
        candidates: [],
      }),
    );

    await supervisor.starts.dispatchQueuedTask(placed.id, { ignoreAsk: true });
    await tick();
    const words = tasks.get(placed.id)?.shape?.placement_wait?.words ?? "";
    expect(words).toContain("is already running 1 crewmate turn");
    const notes = events.filter(
      (event) => event.type === "firstmate_note" && event.taskId === placed.id,
    );
    expect(notes).toContainEqual(expect.objectContaining({ text: `"Placed": ${words}` }));
    expect(
      notes.some((event) =>
        String((event as { text?: string }).text).includes("to confirm preparation"),
      ),
    ).toBe(false);
  });
});
