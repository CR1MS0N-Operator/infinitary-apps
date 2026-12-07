/**
 * INA2-89: the captain pins a review model in Settings, so the reviewer
 * question has nothing left to choose - while that model is one this Mac
 * serves. A pin nothing here serves is passed over by routing, so the
 * question still asks and a standing direction still steers.
 */
import { describe, expect, it } from "vitest";
import type { QuotaService } from "../quota/quotaService";
import { Router } from "../routing/router";
import { openInMemoryDatabase } from "../storage/db";
import { DecisionStore } from "../storage/decisionStore";
import { SettingsStore } from "../storage/settingsStore";
import { reviewPick } from "./reviewPick";

const OPUS = { provider: "anthropic-claude", id: "claude-opus-5-5" };

const STRAY = { provider: "xai", id: "grok-5" };

function routerWith(reviewPin: typeof OPUS | null): Router {
  const db = openInMemoryDatabase();
  const settings = new SettingsStore(db);
  if (reviewPin) settings.setRoleModel("review", reviewPin);
  return new Router({
    decisions: new DecisionStore(db),
    settings,
    quota: { latestModels: () => undefined, latest: () => undefined } as unknown as QuotaService,
    availableModels: () => [OPUS],
  });
}

/** The question counts itself, so a test can say whether it was asked at all. */
function options(router: Router, asked: () => void) {
  return {
    router,
    reviewerChooser: {
      pick: async () => {
        asked();
        return undefined;
      },
    },
    repos: { get: () => ({ name: "Scratch" }) },
    tasks: { policiesOf: () => undefined },
  } as unknown as Parameters<typeof reviewPick>[0];
}

/** What the review start reads before it asks: one offering at every level. */
const MODELS = {
  reviewerModels: async () => ({
    usual: { result: { choice: OPUS } },
    models: [{ ref: OPUS, slots: ["low", "medium", "high", "premium"] }],
  }),
} as unknown as Parameters<typeof reviewPick>[1];

const BUILDING = {
  id: "builder-1",
  title: "a builder's title",
  intent: { goal: "its goal" },
  shape: { deliverable: "change" },
  repoId: "repo-1",
} as unknown as Parameters<typeof reviewPick>[2]["builder"];

const ARGS = {
  builder: BUILDING,
  reviewId: "review-1",
  brief: "the builder's brief",
  shape: { kind: "review" },
  route: {},
  started: {},
} as unknown as Parameters<typeof reviewPick>[2];

describe("The reviewer question", () => {
  it("is not asked while the review model pinned in Settings is one this Mac serves", async () => {
    let asked = 0;
    const pick = await reviewPick(
      options(routerWith(OPUS), () => {
        asked += 1;
      }),
      MODELS,
      ARGS,
    );
    expect(pick).toBeUndefined();
    expect(asked).toBe(0);
  });

  it("is asked when the pinned review model is one nothing here serves", async () => {
    let asked = 0;
    await reviewPick(
      options(routerWith(STRAY), () => {
        asked += 1;
      }),
      MODELS,
      ARGS,
    );
    // Routing passes a stranded pin over, so a direction the question reads
    // still steers instead of dying with the pin.
    expect(asked).toBe(1);
  });

  it("is asked as it was while no review model is pinned", async () => {
    let asked = 0;
    await reviewPick(
      options(routerWith(null), () => {
        asked += 1;
      }),
      MODELS,
      ARGS,
    );
    // The same fixture reaches the question, so the pin above is what silences it.
    expect(asked).toBe(1);
  });
});
