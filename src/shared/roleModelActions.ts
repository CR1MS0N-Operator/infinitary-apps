import { z } from "zod";
import type { ActionLine } from "./actions";
import * as m from "./i18n/messages.generated.ts";
import { piModelRefViewSchema, type RoleModels } from "./quota";

/** The pin for a model's feed line: the row's own name, then where it settled. */
function pinDone(row: string, model: unknown): string {
  const pin = piModelRefViewSchema.nullable().parse(model);
  return `${row} ${pin ? `${pin.provider}/${pin.id}` : m.settingsReasoningAuto()}`;
}

/**
 * The two role-model rows: each pins the model one kind of work uses, reading
 * and setting the same pair of requests.
 */
export const roleModelActions = {
  "review-model": {
    area: "intelligence",
    tier: "asked",
    change: "inf:settings:role-model:set",
    current: "inf:settings:role-model:get",
    value: z.strictObject({ model: piModelRefViewSchema.nullable() }),
    // i18n-exempt: served only to a model, which stays English
    line: "Pin the model that runs a careful review; null restores Auto. Tried before the review's own choice, and passed over, saying why, when no account here serves it.",
    toRequest: (v) => ["review", v.model],
    readValue: (c) => ({ model: (c as RoleModels).review }),
    done: (v) => pinDone(m.settingsRoleReviewModel(), v.model),
  },
  "plan-model": {
    area: "intelligence",
    tier: "asked",
    change: "inf:settings:role-model:set",
    current: "inf:settings:role-model:get",
    value: z.strictObject({ model: piModelRefViewSchema.nullable() }),
    // i18n-exempt: served only to a model, which stays English
    line: "Pin the model that plans a task the first mate sorts as an ordinary plan; null restores Auto. Tried before that task's own choice, and passed over, saying why, when no account here serves it. A plan asking for premium, escalating, naming a model, declaring an intelligence or delivering an operation keeps its own rule.",
    toRequest: (v) => ["plan", v.model],
    readValue: (c) => ({ model: (c as RoleModels).plan }),
    done: (v) => pinDone(m.settingsRolePlanModel(), v.model),
  },
} satisfies Record<string, ActionLine>;
