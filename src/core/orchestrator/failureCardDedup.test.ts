/**
 * Failure-card deduplication and throttling (SCR-1596): an identical raise adds
 * no revision, the refused and plain writers produce one effective card, one
 * failure class is rewritten at most once per ten minutes with countdowns
 * rounded to that tick, and escalation or recovery writes at once.
 */
import { describe, expect, it } from "vitest";
import { setup } from "../../../tests/helpers/cardServiceHarness";
import { FAILURE_CARD_THROTTLE_MS } from "./failureCardPolicy";
import { FIRSTMATE_FAILURE_CARD_ID } from "./hostCards";

function offers(cardStore: ReturnType<typeof setup>["cardStore"]) {
  return cardStore
    .observations(FIRSTMATE_FAILURE_CARD_ID)
    .filter((observation) => observation.kind === "offer");
}

describe("failure card deduplication", () => {
  it("adds no revision when the same failure is raised again", () => {
    // Intent: SCR-1596, an identical raise leaves the card and record unchanged.
    let clock = 1_000;
    const { make, cardStore } = setup(undefined, () => clock);
    const cards = make();
    cards.hostCards.addFirstmateFailureCard("<p>The provider refused the turn.</p>");
    clock = 2_000;
    cards.hostCards.addFirstmateFailureCard("<p>The provider refused the turn.</p>");
    clock = 3_000;
    cards.hostCards.addFirstmateFailureCard("<p>  The provider refused the turn.  </p>");
    expect(offers(cardStore)).toHaveLength(1);
    expect(cards.get(FIRSTMATE_FAILURE_CARD_ID)?.body).toBe(
      "<p>The provider refused the turn.</p>",
    );
    expect(cards.get(FIRSTMATE_FAILURE_CARD_ID)?.createdAt).toBe(1_000);
    cards.dispose();
  });

  it("lets the refused writer win over a plain failure raised in the same second", () => {
    // Intent: SCR-1596, one writer and one revision for a turn's failure card.
    let clock = 1_000;
    const { make, cardStore } = setup(undefined, () => clock);
    const cards = make();
    cards.hostCards.addFirstmateRefusedCard({
      model: "deepseek-v4-flash",
      provider: "Custom",
      error: "429 rate limited",
      other: { provider: "custom", id: "qwen4-35b", name: "qwen4-35b" },
    });
    clock = 1_100;
    cards.hostCards.addFirstmateFailureCard("<p>The provider refused the turn.</p>");
    expect(offers(cardStore)).toHaveLength(1);
    expect(cards.snapshot().filter((card) => card.id === FIRSTMATE_FAILURE_CARD_ID)).toHaveLength(
      1,
    );
    const body = cards.get(FIRSTMATE_FAILURE_CARD_ID)?.body ?? "";
    expect(body).toContain("deepseek-v4-flash");
    expect(body).toContain("qwen4-35b");
    cards.dispose();
  });

  it("throttles one failure class to one rewrite per ten minutes and rounds the countdown", () => {
    // Intent: SCR-1596, one class with minute-by-minute countdown adds at most one revision per ten minutes.
    let clock = 1_000;
    const { make, cardStore } = setup(undefined, () => clock);
    const cards = make();
    cards.hostCards.addFirstmateFailureCard("<p>Try again in 60m.</p>");
    expect(offers(cardStore)).toHaveLength(1);
    // Minute-by-minute countdown rounds to the ten-minute tick: no rewrite.
    for (let minute = 1; minute <= 9; minute += 1) {
      clock += 60_000;
      cards.hostCards.addFirstmateFailureCard(`<p>Try again in ${60 - minute}m.</p>`);
    }
    expect(offers(cardStore)).toHaveLength(1);
    // Another body of the same class inside the window waits.
    clock = 1_000 + FAILURE_CARD_THROTTLE_MS - 1;
    cards.hostCards.addFirstmateFailureCard("<p>A different plain failure.</p>");
    expect(offers(cardStore)).toHaveLength(1);
    // Once the window passes the rewrite lands.
    clock = 1_000 + FAILURE_CARD_THROTTLE_MS;
    cards.hostCards.addFirstmateFailureCard("<p>A different plain failure.</p>");
    expect(offers(cardStore)).toHaveLength(2);
    cards.dispose();
  });

  it("writes a new failure class at once while the first class stays throttled", () => {
    // Intent: issue #3700, one rewrite per failure class per ten minutes and a new class written immediately.
    let clock = 1_000;
    const { make, cardStore } = setup(undefined, () => clock);
    const cards = make();
    cards.hostCards.addFirstmateFailureCard("<p>Upstream 529 overloaded.</p>");
    expect(offers(cardStore)).toHaveLength(1);
    clock = 61_000;
    cards.hostCards.addFirstmateFailureCard("<p>The turn failed.</p>");
    expect(offers(cardStore)).toHaveLength(2);
    // The first class is still inside its own ten-minute window.
    clock = 62_000;
    cards.hostCards.addFirstmateFailureCard("<p>Upstream 529 overloaded again.</p>");
    expect(offers(cardStore)).toHaveLength(2);
    cards.dispose();
  });

  it("writes an escalation and a recovery immediately", () => {
    // Intent: SCR-1596, escalation and recovery are exempt from the throttle.
    let clock = 1_000;
    const { make, cardStore } = setup(undefined, () => clock);
    const cards = make();
    cards.hostCards.addFirstmateFailureCard("<p>The turn failed.</p>");
    expect(offers(cardStore)).toHaveLength(1);
    clock = 2_000;
    cards.hostCards.addFirstmateFailureCard("<p>Your Claude sign-in expired.</p>", {
      signIn: true,
    });
    expect(offers(cardStore)).toHaveLength(2);
    expect(cards.get(FIRSTMATE_FAILURE_CARD_ID)?.body).toContain("sign-in expired");
    // Recovery takes the card down; the next plain failure writes at once.
    cards.hostCards.withdrawHostCard(FIRSTMATE_FAILURE_CARD_ID, "recovered");
    expect(cards.has(FIRSTMATE_FAILURE_CARD_ID)).toBe(false);
    clock = 3_000;
    cards.hostCards.addFirstmateFailureCard("<p>The turn failed.</p>");
    expect(offers(cardStore)).toHaveLength(3);
    expect(cards.get(FIRSTMATE_FAILURE_CARD_ID)?.body).toBe("<p>The turn failed.</p>");
    cards.dispose();
  });
});
