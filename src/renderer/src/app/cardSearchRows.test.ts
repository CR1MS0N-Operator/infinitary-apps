import type { Card } from "@shared/cards";
import { expect, it } from "vitest";
import { type CardSearchState, cardSearchRows } from "./cardSearchRows";

function decision(id: string, title: string, createdAt: number, fields: Partial<Card> = {}): Card {
  return {
    id,
    title,
    createdAt,
    author: "crewmate",
    meta: "Release checklist",
    status: "ready",
    priority: 50,
    body: "<p>Which verification run should the release use?</p>",
    actions: [{ id: "latest", label: "Use the latest run", default: true }],
    ...fields,
  };
}

const shell: CardSearchState = {
  cards: [
    decision("old-aside", "Review the previous release", 1, { minimized: true }),
    decision("shown", "Review offline sync before release", 2, { taskId: "offline-sync" }),
    decision("new", "Review the installer smoke results", 3),
    decision("held", "Review the pricing page", 4),
    decision("new-aside", "Review the rollback steps", 5, { minimized: true }),
  ],
  cardIndex: 0,
  heldBackCardIds: ["held"],
  unreadCardIds: ["shown", "new", "held"],
  records: [],
  thisMac: null,
};

const releaseFacts = (card: Card) =>
  card.taskId === "offline-sync" ? { project: "Desktop client", key: "APP-37" } : {};

// INF-7877 part 3: card words come from the title, project, task key, or author.
it("requires every typed word, across the card's title, project, task key and author", () => {
  expect(cardSearchRows(shell, "app-37 OFFLINE client crewmate", releaseFacts)).toEqual([
    {
      cardId: "shown",
      label: "Review offline sync before release",
      context: "Desktop client · APP-37 · Shown",
      refusal: null,
    },
  ]);
  expect(cardSearchRows(shell, "offline mobile", releaseFacts)).toEqual([]);
  expect(cardSearchRows(shell, "checklist", releaseFacts)).toEqual([]);
});

// INF-7877 part 3: pager order, newest put aside, then held by project focus.
it("lists stack cards before put-aside and held cards, with one state each", () => {
  expect(
    cardSearchRows(shell, "", () => ({})).map(({ cardId, context }) => [cardId, context]),
  ).toEqual([
    ["shown", "Shown"],
    ["new", "New"],
    ["new-aside", "Put aside"],
    ["old-aside", "Put aside"],
    ["held", "Other project"],
  ]);
});

// INF-7877 part 3: a view with changes off may read a put-aside row, not restore it.
it("explains why a put-aside card cannot return in a read-only view", () => {
  const remote: CardSearchState = {
    ...shell,
    thisMac: {
      role: "view",
      name: "Studio",
      address: "192.0.2.10",
      joinedAt: 0,
      contact: "in-reach",
      readOnly: "older-there",
      heardAt: null,
      caughtUp: 0,
    },
  };
  expect(cardSearchRows(remote, "rollback", () => ({}))[0]?.refusal).toBe(
    "Update Infinitary on Studio to make changes",
  );
  expect(cardSearchRows(remote, "pricing", () => ({}))[0]?.refusal).toBeNull();
});

// INF-7877 part 3: search lists open cards, not the ended entries the stack still shows.
it("omits a visible card that its author ended", () => {
  const ended = decision("ended", "Review the retired installer", 1, {
    ended: {
      by: "crewmate",
      at: 2,
      line: "Its crewmate ended this card. Nothing on it waits on you.",
    },
  });
  expect(cardSearchRows({ ...shell, cards: [ended] }, "installer", () => ({}))).toEqual([]);
});
