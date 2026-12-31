/**
 * Failure-card deduplication and throttling (issue #3700): an identical raise
 * adds no revision, one failure kind on one model and account is rewritten at
 * most once per ten minutes, the provider's own remaining time shows as it
 * came, a new kind or an escalation writes at once, and a recovery clears it.
 */
import { describe, expect, it } from "vitest";
import { setup } from "../../../tests/helpers/cardServiceHarness";
import { FAILURE_CARD_THROTTLE_MS } from "./failureCardPolicy";
import { FIRSTMATE_FAILURE_CARD_ID } from "./hostCards";

const MODEL = { provider: "fm-mock", id: "mock-1" } as const;
const OTHER_MODEL = { provider: "fm-mock", id: "mock-2" } as const;

function offers(cardStore: ReturnType<typeof setup>["cardStore"]) {
  return cardStore
    .observations(FIRSTMATE_FAILURE_CARD_ID)
    .filter((observation) => observation.kind === "offer");
}

describe("failure card deduplication", () => {
  it("adds no revision when the same failure is raised again", () => {
    // Intent: issue #3700, an identical raise leaves the card and record unchanged.
    let clock = 1_000;
    const { make, cardStore } = setup(undefined, () => clock);
    const cards = make();
    cards.hostCards.addFirstmateFailureCard("<p>The provider refused the turn.</p>", {
      error: "The provider refused the turn.",
    });
    clock = 2_000;
    cards.hostCards.addFirstmateFailureCard("<p>The provider refused the turn.</p>", {
      error: "The provider refused the turn.",
    });
    clock = 3_000;
    cards.hostCards.addFirstmateFailureCard("<p>  The provider refused the turn.  </p>", {
      error: "The provider refused the turn.",
    });
    expect(offers(cardStore)).toHaveLength(1);
    expect(cards.get(FIRSTMATE_FAILURE_CARD_ID)?.body).toBe(
      "<p>The provider refused the turn.</p>",
    );
    expect(cards.get(FIRSTMATE_FAILURE_CARD_ID)?.createdAt).toBe(1_000);
    cards.dispose();
  });

  it("shows the provider's own remaining time and leaves it out only when comparing cards", () => {
    // Intent: issue #3700, a countdown keeps the provider's words as they came and adds no update when only its time changed.
    let clock = 1_000;
    const { make, cardStore } = setup(undefined, () => clock);
    const cards = make();
    const facts = { model: MODEL, account: "acct_1" };
    cards.hostCards.addFirstmateFailureCard("<p>Try again in 20s.</p>", {
      ...facts,
      error: "Try again in 20s.",
    });
    expect(offers(cardStore)).toHaveLength(1);
    expect(cards.get(FIRSTMATE_FAILURE_CARD_ID)?.body).toContain("Try again in 20s.");
    expect(cards.get(FIRSTMATE_FAILURE_CARD_ID)?.body).not.toContain("10m");
    clock = 6_000;
    cards.hostCards.addFirstmateFailureCard("<p>Try again in 15s.</p>", {
      ...facts,
      error: "Try again in 15s.",
    });
    expect(offers(cardStore)).toHaveLength(1);
    expect(cards.get(FIRSTMATE_FAILURE_CARD_ID)?.body).toContain("Try again in 20s.");

    cards.hostCards.withdrawHostCard(FIRSTMATE_FAILURE_CARD_ID, "recovered");
    clock = 7_000;
    cards.hostCards.addFirstmateFailureCard("<p>Resets in 5 days.</p>", {
      ...facts,
      error: "Resets in 5 days.",
    });
    expect(offers(cardStore)).toHaveLength(2);
    expect(cards.get(FIRSTMATE_FAILURE_CARD_ID)?.body).toContain("Resets in 5 days.");
    expect(cards.get(FIRSTMATE_FAILURE_CARD_ID)?.body).not.toContain("120h");

    cards.hostCards.withdrawHostCard(FIRSTMATE_FAILURE_CARD_ID, "recovered");
    clock = 8_000;
    cards.hostCards.addFirstmateFailureCard("<p>Resets in 3 hours and 20 minutes.</p>", {
      ...facts,
      error: "Resets in 3 hours and 20 minutes.",
    });
    expect(offers(cardStore)).toHaveLength(3);
    expect(cards.get(FIRSTMATE_FAILURE_CARD_ID)?.body).toContain(
      "Resets in 3 hours and 20 minutes.",
    );
    expect(cards.get(FIRSTMATE_FAILURE_CARD_ID)?.body).not.toContain("3hand");
    clock = 9_000;
    cards.hostCards.addFirstmateFailureCard("<p>Resets in 3 hours and 10 minutes.</p>", {
      ...facts,
      error: "Resets in 3 hours and 10 minutes.",
    });
    expect(offers(cardStore)).toHaveLength(3);
    expect(cards.get(FIRSTMATE_FAILURE_CARD_ID)?.body).toContain(
      "Resets in 3 hours and 20 minutes.",
    );
    cards.dispose();
  });

  it("replaces the stuck card once the first mate is no longer stuck", () => {
    // Intent: issue #3700, a new plain failure after a stuck card shows at once even inside the throttle.
    let clock = 1_000;
    const { make, cardStore } = setup(undefined, () => clock);
    const cards = make();
    const facts = { model: MODEL, account: "acct_1" };
    cards.hostCards.addFirstmateFailureCard("<p>Upstream 529 overloaded.</p>", {
      ...facts,
      error: "Upstream 529 overloaded.",
    });
    expect(offers(cardStore)).toHaveLength(1);
    clock = 2_000;
    cards.hostCards.addFirstmateRefusedCard(
      {
        model: "mock-1",
        provider: "fm-mock",
        error: "429 rate limited",
        other: { provider: "fm-mock", id: "mock-2", name: "mock-2" },
      },
      facts,
    );
    expect(offers(cardStore)).toHaveLength(2);
    expect(cards.get(FIRSTMATE_FAILURE_CARD_ID)?.body).toContain("mock-1");
    clock = 3_000;
    cards.hostCards.addFirstmateFailureCard("<p>Upstream 503 overloaded.</p>", {
      ...facts,
      error: "Upstream 503 overloaded.",
    });
    expect(offers(cardStore)).toHaveLength(3);
    expect(cards.get(FIRSTMATE_FAILURE_CARD_ID)?.body).toContain("Upstream 503 overloaded.");
    cards.dispose();
  });

  it("throttles one failure kind on one model and account to one rewrite per ten minutes", () => {
    // Intent: issue #3700, repeated failures of one kind add at most one update per ten minutes.
    let clock = 1_000;
    const { make, cardStore } = setup(undefined, () => clock);
    const cards = make();
    const facts = { model: MODEL, account: "acct_1" };
    cards.hostCards.addFirstmateFailureCard("<p>Upstream 529 overloaded.</p>", {
      ...facts,
      error: "Upstream 529 overloaded.",
    });
    expect(offers(cardStore)).toHaveLength(1);
    clock = 61_000;
    cards.hostCards.addFirstmateFailureCard("<p>Upstream 503 overloaded.</p>", {
      ...facts,
      error: "Upstream 503 overloaded.",
    });
    expect(offers(cardStore)).toHaveLength(1);
    clock = 1_000 + FAILURE_CARD_THROTTLE_MS - 1;
    cards.hostCards.addFirstmateFailureCard("<p>Service unavailable.</p>", {
      ...facts,
      error: "Service unavailable.",
    });
    expect(offers(cardStore)).toHaveLength(1);
    clock = 1_000 + FAILURE_CARD_THROTTLE_MS;
    cards.hostCards.addFirstmateFailureCard("<p>Internal server error.</p>", {
      ...facts,
      error: "Internal server error.",
    });
    expect(offers(cardStore)).toHaveLength(2);
    expect(cards.get(FIRSTMATE_FAILURE_CARD_ID)?.body).toContain("Internal server error.");
    cards.dispose();
  });

  it("writes a new failure kind at once and tells unnamed failures apart by their words", () => {
    // Intent: issue #3700, a new kind or new unnamed words writes at once while the first kind stays throttled.
    let clock = 1_000;
    const { make, cardStore } = setup(undefined, () => clock);
    const cards = make();
    const facts = { model: MODEL, account: "acct_1" };
    cards.hostCards.addFirstmateFailureCard("<p>Upstream 529 overloaded.</p>", {
      ...facts,
      error: "Upstream 529 overloaded.",
    });
    expect(offers(cardStore)).toHaveLength(1);
    clock = 2_000;
    cards.hostCards.addFirstmateFailureCard("<p>Could not reach the provider.</p>", {
      ...facts,
      error: "fetch failed",
    });
    expect(offers(cardStore)).toHaveLength(2);
    clock = 3_000;
    cards.hostCards.addFirstmateFailureCard("<p>Mystery alpha.</p>", {
      ...facts,
      error: "Mystery alpha.",
    });
    expect(offers(cardStore)).toHaveLength(3);
    clock = 4_000;
    cards.hostCards.addFirstmateFailureCard("<p>Mystery alpha, different card.</p>", {
      ...facts,
      error: "Mystery alpha.",
    });
    expect(offers(cardStore)).toHaveLength(3);
    clock = 5_000;
    cards.hostCards.addFirstmateFailureCard("<p>Mystery beta.</p>", {
      ...facts,
      error: "Mystery beta.",
    });
    expect(offers(cardStore)).toHaveLength(4);
    clock = 6_000;
    cards.hostCards.addFirstmateFailureCard("<p>Upstream 529 overloaded again.</p>", {
      ...facts,
      error: "Upstream 529 overloaded again.",
    });
    expect(offers(cardStore)).toHaveLength(4);
    cards.dispose();
  });

  it("counts the same failure on another model or account as new", () => {
    // Intent: issue #3700, model and account are part of what makes two failures the same.
    let clock = 1_000;
    const { make, cardStore } = setup(undefined, () => clock);
    const cards = make();
    cards.hostCards.addFirstmateFailureCard("<p>mock-1: Upstream 529 overloaded.</p>", {
      error: "Upstream 529 overloaded.",
      model: MODEL,
      account: "acct_1",
    });
    expect(offers(cardStore)).toHaveLength(1);
    clock = 2_000;
    cards.hostCards.addFirstmateFailureCard("<p>mock-2: Upstream 529 overloaded.</p>", {
      error: "Upstream 529 overloaded.",
      model: OTHER_MODEL,
      account: "acct_1",
    });
    expect(offers(cardStore)).toHaveLength(2);
    clock = 3_000;
    cards.hostCards.addFirstmateFailureCard("<p>mock-2: Upstream 529 overloaded again.</p>", {
      error: "Upstream 529 overloaded again.",
      model: OTHER_MODEL,
      account: "acct_2",
    });
    expect(offers(cardStore)).toHaveLength(3);
    clock = 4_000;
    cards.hostCards.addFirstmateFailureCard("<p>mock-2: Upstream 529 overloaded again.</p>", {
      error: "Upstream 529 overloaded again.",
      model: OTHER_MODEL,
      account: "acct_2",
    });
    expect(offers(cardStore)).toHaveLength(3);
    cards.dispose();
  });

  it("uses typed failure facts before provider words", () => {
    // Intent: issue #3700, a typed cut-off groups failures the provider words name differently.
    let clock = 1_000;
    const { make, cardStore } = setup(undefined, () => clock);
    const cards = make();
    const facts = { model: MODEL, account: "acct_1" };
    cards.hostCards.addFirstmateFailureCard("<p>Quota window one.</p>", {
      ...facts,
      error: "Vendor-specific quota window one",
      cutOff: { class: "no_headroom" },
    });
    expect(offers(cardStore)).toHaveLength(1);
    clock = 2_000;
    cards.hostCards.addFirstmateFailureCard("<p>Quota window two.</p>", {
      ...facts,
      error: "Vendor-specific quota window two",
      cutOff: { class: "no_headroom" },
    });
    expect(offers(cardStore)).toHaveLength(1);
    clock = 1_000 + FAILURE_CARD_THROTTLE_MS;
    cards.hostCards.addFirstmateFailureCard("<p>Quota window three.</p>", {
      ...facts,
      error: "Vendor-specific quota window three",
      cutOff: { class: "no_headroom" },
    });
    expect(offers(cardStore)).toHaveLength(2);
    cards.dispose();
  });

  it("writes an escalation and a recovery immediately", () => {
    // Intent: issue #3700, stuck, sign-in, runaway-stop and recovery are exempt from the throttle.
    let clock = 1_000;
    const { make, cardStore } = setup(undefined, () => clock);
    const cards = make();
    const facts = { model: MODEL, account: "acct_1" };
    cards.hostCards.addFirstmateFailureCard("<p>Connection error.</p>", {
      ...facts,
      error: "Connection error.",
    });
    expect(offers(cardStore)).toHaveLength(1);
    clock = 2_000;
    cards.hostCards.addFirstmateFailureCard(
      "<p>No signed-in model is available on that subscription.</p>",
      { ...facts, error: "No signed-in model is available on that subscription." },
    );
    expect(offers(cardStore)).toHaveLength(2);
    expect(cards.get(FIRSTMATE_FAILURE_CARD_ID)?.body).toContain(
      "No signed-in model is available on that subscription.",
    );
    clock = 3_000;
    cards.hostCards.addFirstmateFailureCard("<p>Another sign-in problem.</p>", {
      ...facts,
      error: "Something vague",
      reason: "sign_in",
    });
    expect(offers(cardStore)).toHaveLength(3);
    clock = 4_000;
    cards.hostCards.addFirstmateFailureCard("<p>Runaway stop.</p>", {
      ...facts,
      error: "Response incomplete: max_time_limit",
      runStop: true,
    });
    expect(offers(cardStore)).toHaveLength(4);
    cards.hostCards.withdrawHostCard(FIRSTMATE_FAILURE_CARD_ID, "recovered");
    expect(cards.has(FIRSTMATE_FAILURE_CARD_ID)).toBe(false);
    clock = 5_000;
    cards.hostCards.addFirstmateFailureCard("<p>Connection error.</p>", {
      ...facts,
      error: "Connection error.",
    });
    expect(offers(cardStore)).toHaveLength(5);
    expect(cards.get(FIRSTMATE_FAILURE_CARD_ID)?.body).toBe("<p>Connection error.</p>");
    cards.dispose();
  });
});
