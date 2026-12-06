import { planCounts, type TaskPlan } from "@shared/taskPlan";

/** How long ago, in the words the first mate's context and a crewmate's answers both use. */
export function ageText(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000);
  // i18n-exempt: served to a model, never shown to a person
  if (minutes < 1) return "just now";
  // i18n-exempt: served to a model, never shown to a person
  if (minutes < 60) return `${minutes}m ago`;
  // i18n-exempt: served to a model, never shown to a person
  return `${Math.floor(minutes / 60)}h ago`;
}

/**
 * The task's saved plan as a crewmate is handed it back (INF-9143, INF-9157):
 * a fold can drop the list from its conversation, after which it cannot send
 * "the whole list, unchanged if nothing moved". It reads its age, the count
 * and current item as the record's Progress row shows them, and every item
 * as JSON the crewmate can send back unchanged, which leaves the saved plan
 * as it is. Served to a crewmate's model, never shown to a person.
 */
export function savedPlanText(plan: TaskPlan, now: number): string {
  const { done, total, current } = planCounts(plan.items);
  // i18n-exempt: served to a crewmate's model, never shown to a person
  const where = current ? current.label : done === total ? "all done" : "between items";
  const items = plan.items.map(({ label, short, state }) => ({ label, short, state }));
  // i18n-exempt: served to a crewmate's model, never shown to a person
  return `saved plan, sent ${ageText(now - plan.at)}, reads ${done} of ${total} · ${where}: ${JSON.stringify(items)}`;
}

/** Whether an item of the plan is still to be done: one reads current or next. */
export function planOpen(plan: TaskPlan): boolean {
  return plan.items.some((item) => item.state === "current" || item.state === "next");
}
