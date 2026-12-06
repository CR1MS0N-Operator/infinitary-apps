import type { AutomationEventItem } from "@shared/automation";
import type { ScheduleSpec } from "../storage/scheduleStore";

/** The events a run carries, as its wake names them, with the rule's Only if condition. */
export function eventsFact(
  found: { name: string; label: string },
  count: number,
  spec: ScheduleSpec,
) {
  const onlyIf = spec.kind === "event" ? spec.waitsFor?.trim() : undefined;
  return { integration: found.name, label: found.label, count, ...(onlyIf ? { onlyIf } : {}) };
}

/** The items not yet carried by a run of this rule, each once. */
export function newItems(
  items: readonly AutomationEventItem[],
  carried: ReadonlySet<string>,
): AutomationEventItem[] {
  const seen = new Set(carried);
  return items.filter((item) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
}
