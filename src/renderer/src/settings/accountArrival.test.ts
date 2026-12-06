import { describe, expect, it } from "vitest";
import {
  type ArrivalPhase,
  type ArrivalReach,
  arrivalNext,
  arrivalOf,
  HOME_GROUP,
} from "./accountArrival";

// INF-8749: a sign-in a card asked for, kept while its computer is reconnecting,
// out of reach or older, "starts once when the computer is back, while Settings
// stays open". The rule: a kept request starts at most once, only while its
// computer is in reach, and does start on the first reading in reach unless the
// person cancelled it before.

const EVENTS: readonly (ArrivalReach | "cancel")[] = [
  "in-reach",
  "connecting",
  "away",
  "older",
  "cancel",
];
const BOUND = 7;

function* sequences(length: number): Generator<(ArrivalReach | "cancel")[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const head of sequences(length - 1)) for (const event of EVENTS) yield [...head, event];
}

describe("a landed sign-in kept until its computer is back", () => {
  it(`starts at most once, only in reach, and on the first reading in reach before any cancel: every sequence of up to ${BOUND} readings`, () => {
    let cases = 0;
    for (let length = 0; length <= BOUND; length += 1) {
      for (const events of sequences(length)) {
        cases += 1;
        let phase: ArrivalPhase = "kept";
        const startedAt: number[] = [];
        events.forEach((event, index) => {
          const next = arrivalNext(phase, event);
          if (next.start) startedAt.push(index);
          phase = next.phase;
        });
        const firstReach = events.indexOf("in-reach");
        const firstCancel = events.indexOf("cancel");
        const expected =
          firstReach >= 0 && (firstCancel < 0 || firstReach < firstCancel) ? [firstReach] : [];
        if (startedAt.join() !== expected.join())
          throw new Error(
            `${events.join(" → ")}: started at [${startedAt}], expected [${expected}]`,
          );
      }
    }
    expect(cases).toBe((5 ** (BOUND + 1) - 1) / 4);
  });
});

describe("where a card's open effect lands", () => {
  it("reads an account on a computer that runs work from accountId@computer, and this computer's from the id alone", () => {
    expect(arrivalOf({ restoreAccountId: "seat@work", target: "subscriptions" })).toEqual({
      group: "work",
      accountId: "seat",
    });
    expect(arrivalOf({ restoreAccountId: "claude", target: "subscriptions" })).toEqual({
      group: HOME_GROUP,
      accountId: "claude",
    });
  });

  it("lands a new account on its group's Add account foot, and nowhere for another tab", () => {
    expect(
      arrivalOf({
        target: "subscriptions",
        signInOn: { deviceId: "work", providerId: "openai-codex" },
      }),
    ).toEqual({ group: "work", providerId: "openai-codex" });
    expect(arrivalOf({ target: "subscriptions", addAccount: "anthropic-claude" })).toEqual({
      group: HOME_GROUP,
      providerId: "anthropic-claude",
    });
    expect(arrivalOf({ target: "projects", addAccount: "anthropic-claude" })).toBeNull();
  });
});
