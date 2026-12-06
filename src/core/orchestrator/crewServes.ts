import type { ServedCapabilities } from "@shared/capabilities";
import type { TaskService } from "../tasks/taskService";
import { capabilitiesFor } from "./capabilities";
import type { CrewFacts } from "./crewFacts";

/**
 * A crewmate's session served the set its task declared (INA2-12's plan):
 * resolved at each open from the record's declaration and the host's own
 * typed facts, applied to the spec before the session opens, and stamped on
 * the record once it did. A task recorded before capabilities resolves to
 * undefined and its session keeps everything, as it always served.
 */
export function resolveCapabilities(
  tasks: TaskService,
  facts: Pick<CrewFacts, "isPersonalTask">,
  taskId: string,
): ServedCapabilities | undefined {
  return capabilitiesFor(tasks.get(taskId), facts.isPersonalTask(taskId));
}

/** What this conversation opened with, on the record for its Info tab. */
export function stampCapabilities(
  tasks: TaskService,
  taskId: string,
  capabilities: ServedCapabilities | undefined,
): void {
  if (capabilities) tasks.capabilities.recordServed(taskId, capabilities);
}
