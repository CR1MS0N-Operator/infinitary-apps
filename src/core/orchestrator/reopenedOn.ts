import { levelDefaultReasoning } from "@shared/routingPolicy";
import type { TaskRecord } from "../storage/taskRecords";
import type { CrewCore } from "./crewCore";
import type { CrewmateSpec } from "./crewSession";

/**
 * What a reopen asks for (INF-1272): the model of the task's newest
 * routing choice, its start's or its newest move's, at the effort a move
 * works out - here or on a computer that runs work. A Claude conversation
 * that starts over after an update has no transcript to restore a model
 * from, so without this it opens on the client's default. A client's
 * fallback is not a routing choice, so the reopen asks for the original
 * again. A task that never routed opens as its session restores it. A
 * model that left every level was routed again before this, or the open
 * waited for one (`TaskMoves.routeAgainIfLeft`), so the choice read here
 * is held, or was the newest model named.
 */
export function reopenedOn(
  core: Pick<CrewCore, "options">,
  record: TaskRecord,
): Pick<CrewmateSpec, "model" | "thinkingLevel" | "quick"> {
  const routed = core.options.router?.servedChoice(record.id);
  if (!routed) return {};
  const chosen =
    record.shape?.override_reasoning ??
    core.options.router?.reasoningChoice(routed.model, routed.slot);
  return {
    model: routed.model,
    thinkingLevel: chosen ?? levelDefaultReasoning(routed.slot),
    // As its start did: Quick care opens a rung lower unless an effort was chosen.
    ...(record.shape?.rigor === "quick" && !chosen ? { quick: true } : {}),
  };
}
