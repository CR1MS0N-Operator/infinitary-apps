import { describe, expect, it } from "vitest";
import {
  ANTIGRAVITY_WITH_OLDER,
  takeAntigravityStartersOut,
} from "../../../tests/fixtures/antigravity/offeredModels";
import { type AccountModels, ModelSlots } from "../routing/modelSlots";
import { openInMemoryDatabase } from "../storage/db";
import { SettingsStore } from "../storage/settingsStore";
import { createAppTools } from "./appTools";

// The captain's words on the approved plan: "give first mate a way to see the
// full list when needed" - the off models it can still run when a task names one.

const codex: AccountModels = {
  accountId: "acct-codex",
  accountLabel: "personal",
  providerId: "openai-codex",
  models: [
    { provider: "openai-codex", id: "gpt-6.2-astra" },
    { provider: "openai-codex", id: "gpt-6.1-sol" },
  ],
};

function offeredRead() {
  const slots = new ModelSlots({
    settings: new SettingsStore(openInMemoryDatabase()),
    // Antigravity signed in on another computer, Codex on this one.
    accounts: () => [codex, { ...ANTIGRAVITY_WITH_OLDER, place: "Studio" }],
    quotaModels: () => undefined,
  });
  // Seeding places the starters; with Antigravity's taken back out, its three listed and one by-name are off.
  slots.reconcile();
  takeAntigravityStartersOut(slots);
  const tool = createAppTools({
    dispatch: ((channel: string) => {
      if (channel !== "inf:models:slots") throw new Error(`Unexpected request ${channel}`);
      return Promise.resolve(slots.view());
    }) as never,
    actor: () => ({ kind: "firstmate", wake: "captain" }),
  }).find((candidate) => candidate.name === "app_state");
  if (!tool) throw new Error("Missing app_state");
  return async (args?: Record<string, unknown>) =>
    JSON.parse((await tool.run({ read: "models.offered", ...(args ? { args } : {}) })).text);
}

const neon = {
  key: "google-antigravity/gemini-4-neon",
  name: "Gemini 4 Neon",
  provider: "Antigravity",
  computer: "Studio",
};
const olderNeon = {
  key: "google-antigravity/gemini-3-neon",
  name: "Gemini 3 Neon",
  provider: "Antigravity",
  computer: "Studio",
};

describe("the first mate's read of the off models", () => {
  it("lists every offered model in no level, listed and by-name, and none placed", async () => {
    const answer = await offeredRead()();
    expect(answer.read).toBe("models.offered");
    expect(answer.value.total).toBe(4);
    expect(answer.value.models.map((row: { key: string }) => row.key).toSorted()).toEqual([
      "google-antigravity/gemini-3-neon",
      "google-antigravity/gemini-4-carbon",
      "google-antigravity/gemini-4-hydrogen",
      "google-antigravity/gemini-4-neon",
    ]);
  });

  it("narrows to the rows holding every word of its text, whatever their case", async () => {
    const read = offeredRead();
    const both = (await read({ text: "neon" })).value;
    expect(both.total).toBe(2);
    expect(both.models).toEqual(expect.arrayContaining([neon, olderNeon]));
    expect((await read({ text: "4 NEON" })).value.models).toEqual([neon]);
    expect((await read({ text: "sol" })).value).toEqual({ total: 0, models: [] });
  });
});
