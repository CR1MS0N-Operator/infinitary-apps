import type { AccountModels, ModelSlots } from "../../../src/core/routing/modelSlots";
import { STARTER_SLOTS } from "../../../src/shared/modelSlots.ts";

/**
 * The Gemini models one Antigravity sign-in serves after `AntigravityOffers`
 * leaves out Orchestrator pairings (INF-9508).
 */
export const ANTIGRAVITY_OFFERED: AccountModels = {
  accountId: "acct-antigravity",
  accountLabel: "work",
  providerId: "google-antigravity",
  models: [
    { provider: "google-antigravity", id: "gemini-4-neon", name: "Gemini 4 Neon" },
    { provider: "google-antigravity", id: "gemini-4-carbon", name: "Gemini 4 Carbon" },
    { provider: "google-antigravity", id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" },
  ],
};

/**
 * The same sign-in with an older generation still offered beside them: model
 * lists keep only a family's newest version listed, so this one is by-name,
 * and two names hold "Neon" (Gemini 4 Neon and Gemini 3 Neon).
 */
export const ANTIGRAVITY_WITH_OLDER: AccountModels = {
  ...ANTIGRAVITY_OFFERED,
  models: [
    ...ANTIGRAVITY_OFFERED.models,
    { provider: "google-antigravity", id: "gemini-3-neon", name: "Gemini 3 Neon" },
  ],
};

/**
 * Takes Antigravity's starter rows back out of their levels after seeding,
 * as on an install that saw these models before the starters shipped or
 * where the person took them out: every offered Gemini model is then off.
 */
export function takeAntigravityStartersOut(slots: ModelSlots): void {
  for (const [id, levels] of Object.entries(STARTER_SLOTS["google-antigravity"] ?? {})) {
    for (const level of levels) slots.setSlotMembership(`google-antigravity/${id}`, level, false);
  }
}

/** The sign-in's models with no starter-map row, so nothing seeds or starter-routes them. */
export const ANTIGRAVITY_WITHOUT_STARTERS: AccountModels = {
  ...ANTIGRAVITY_WITH_OLDER,
  models: ANTIGRAVITY_WITH_OLDER.models.filter(
    (model) => !(model.id in (STARTER_SLOTS["google-antigravity"] ?? {})),
  ),
};
