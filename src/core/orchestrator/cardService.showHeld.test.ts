import { onStage } from "@shared/cards";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setup } from "../../../tests/helpers/cardServiceHarness";
import { seedTask } from "../tasks/seedTask";
import type { CardService } from "./cardService";

// INF-8284 (chosen on its card, built in INF-8285): a crewmate raised a step
// note mid-turn and kept working, so the card waited for a close-out that
// never came, and the first mate's show-card did nothing. Showing a card
// brings it up.

function onTheStack(cards: CardService, id: string): boolean {
  const card = cards.snapshot().find((c) => c.id === id);
  return card !== undefined && onStage(card) && !card.minimized;
}

describe("show-card on a crewmate card waiting for its close-out", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("brings the card up while the crewmate's turn still runs", () => {
    const f = setup();
    seedTask(f.tasks, {
      id: "t1",
      title: "Give every Claude account its own login",
      status: "running",
    });
    const cards = f.make();
    const id = cards.emitCrewmateCard(
      "t1",
      {
        id: "live-proof-steps",
        title: "Live proof: sign in with your other Claude account now",
        body: "<p>Step 1 of 5: in the browser tab Claude just opened, sign in with your other Claude account.</p>",
        actions: [],
        holdsPlace: true,
      },
      "Give every Claude account its own login",
      "Claude Opus 5.5",
    );
    expect(onTheStack(cards, id)).toBe(false);

    cards.showOpenCard(id);

    expect(onTheStack(cards, id)).toBe(true);
    expect(cards.get(id)?.awaiting).toBeUndefined();
    // Its task's timeline records the arrival once, as a close-out would.
    const raised = f.tasks
      .timeline("t1")
      .filter((event) => event.kind === "card_raised" && event.ref === id);
    expect(raised).toHaveLength(1);
    cards.dispose();
  });

  // The incident's crewmate revised step 1 into step 2 under the first
  // mate's thread line while the card was held; showing it releases the
  // revision's line with the card.
  it("releases the revision lines written while the card was held", () => {
    const f = setup();
    seedTask(f.tasks, {
      id: "t1",
      title: "Give every Claude account its own login",
      status: "running",
    });
    const cards = f.make();
    const step = {
      id: "live-proof-steps",
      title: "Live proof: sign in with your other Claude account now",
      body: "<p>Step 1 of 5: sign in with your other Claude account.</p>",
      actions: [],
      holdsPlace: true,
    };
    const id = cards.emitCrewmateCard("t1", step, "m");
    cards.addMessage(id, "firstmate", "Signed in on the work account; go on to step 2.");
    cards.emitCrewmateCard(
      "t1",
      {
        ...step,
        body: "<p>Step 2 of 5: open Settings, then Subscriptions.</p>",
        reply: "Step 2 is up.",
      },
      "m",
    );
    const revisionLine = () => f.cardStore.messages(id).find((message) => message.revision);
    expect(revisionLine()?.revision?.released).toBe(false);

    cards.showOpenCard(id);

    expect(onTheStack(cards, id)).toBe(true);
    expect(revisionLine()?.revision?.released).toBe(true);
    cards.dispose();
  });

  // The captain's choice on INF-8285's review: a step card already on the
  // stack that its crewmate revises in place mid-turn shows the new step
  // when it is shown, without waiting for the crewmate's turn to end.
  it("brings up a held edit of a card already on the stack", () => {
    const f = setup();
    seedTask(f.tasks, {
      id: "t1",
      title: "Give every Claude account its own login",
      status: "running",
    });
    const cards = f.make();
    const step = {
      id: "live-proof-steps",
      title: "Live proof: sign in with your other Claude account now",
      body: "<p>Step 1 of 5: sign in with your other Claude account.</p>",
      actions: [],
      holdsPlace: true,
    };
    const id = cards.emitCrewmateCard("t1", step, "m");
    cards.closeOut({ kind: "crewmate", taskId: "t1" }, "report");
    cards.addMessage(id, "firstmate", "Signed in on the work account; go on to step 2.");
    const drawn = () => cards.snapshot().find((card) => card.id === id)?.body;
    expect(drawn()).toBe(step.body);
    const stepTwo = "<p>Step 2 of 5: open Settings, then Subscriptions.</p>";
    cards.emitCrewmateCard("t1", { ...step, body: stepTwo }, "m");
    cards.closeOut({ kind: "crewmate", taskId: "t1" }, "report");
    expect(drawn()).toBe(step.body);

    const revisionLine = () => f.cardStore.messages(id).find((message) => message.revision);
    expect(revisionLine()?.revision?.released).toBe(false);

    cards.showOpenCard(id);

    expect(drawn()).toBe(stepTwo);
    expect(revisionLine()?.revision?.released).toBe(true);
    const before = cards.snapshot().find((card) => card.id === id);
    cards.closeOut({ kind: "crewmate", taskId: "t1" }, "idle");
    expect(cards.snapshot().find((card) => card.id === id)).toEqual(before);
    cards.dispose();
  });

  // INF-926 and INF-797: a card the captain replied under is already on the
  // stage; once its crewmate answers and edits it mid-turn it waits for that
  // turn's end, and showing it neither ends the wait nor draws the edit early.
  it("leaves a replied-under card waiting for its crewmate's turn end", () => {
    const f = setup();
    seedTask(f.tasks, {
      id: "t1",
      title: "Give every Claude account its own login",
      status: "running",
    });
    const cards = f.make();
    const id = cards.emitCrewmateCard(
      "t1",
      {
        id: "pick-account",
        title: "Which Claude account signs in first?",
        body: "<p>Pick the account to sign in with first.</p>",
        actions: [
          { id: "work", label: "Work account", default: true },
          { id: "home", label: "Home account" },
        ],
      },
      "m",
    );
    cards.closeOut({ kind: "crewmate", taskId: "t1" }, "report");
    const question = cards.addMessage(id, "captain", "why the work account first?");
    cards.emitCrewmateCard(
      "t1",
      {
        id: "pick-account",
        title: "Which Claude account signs in first?",
        body: "<p>Pick the account that holds the subscription first.</p>",
        actions: [
          { id: "work", label: "Work account", default: true },
          { id: "home", label: "Home account" },
        ],
        reply: "It holds the subscription.",
        answersMessage: question.id,
      },
      "m",
    );
    expect(cards.get(id)?.awaiting).toBe("close-out");
    const drawn = () => cards.snapshot().find((card) => card.id === id)?.body;
    expect(drawn()).toBe("<p>Pick the account to sign in with first.</p>");

    cards.showOpenCard(id);

    expect(cards.get(id)?.awaiting).toBe("close-out");
    expect(drawn()).toBe("<p>Pick the account to sign in with first.</p>");
    cards.closeOut({ kind: "crewmate", taskId: "t1" }, "idle");
    expect(cards.get(id)?.awaiting).toBeUndefined();
    expect(drawn()).toBe("<p>Pick the account that holds the subscription first.</p>");
    cards.dispose();
  });
});
