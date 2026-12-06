import type { TaskRecord } from "../storage/taskRecords";
import { TaskService } from "../tasks/taskService";
import { REQUESTED_GO_LINES } from "../tasks/taskStarts";
import type { CrewCore } from "./crewCore";

/**
 * Whether this start is a task's first and needs a go (docs/task-graph.md,
 * "A queued task's go"): not a review or a repair assessment, which follow
 * their builder, nor a program's part, which follows its program's, and
 * with no go, no earlier start and no wait for room on record (a wait saved
 * before goes were recorded had its go).
 */
export function awaitsGo(core: CrewCore, record: TaskRecord): boolean {
  return (
    firstStartTakesGo(record) &&
    record.shape?.placement_wait === undefined &&
    !core.options.tasks.starts.hadGo(record.id)
  );
}

/** A task never started whose first start rests on a go, whether or not it has one. */
export function firstStartTakesGo(record: TaskRecord): boolean {
  return (
    !TaskService.isDeliveryChild(record) &&
    record.shape?.kind !== "review" &&
    record.shape?.program_part === undefined &&
    record.startedAt == null
  );
}

/**
 * A first start reaches placement only on a go. One someone asked for is
 * that go, which its claim's starting line keeps, or its own line when it
 * ends short of the claim (`keepAskedGo`); the ready sweep's waits
 * for the first mate's (`HostOps.askFirstmateForGo`), which a start as is
 * stands in for when the first mate cannot answer. True when this start
 * waits for the first mate.
 */
export function heldForGo(
  core: CrewCore,
  record: TaskRecord,
  requested: { by: "captain" | "firstmate" } | undefined,
): boolean {
  if (!awaitsGo(core, record) || requested) return false;
  return core.hostOps.askFirstmateForGo(record);
}

/**
 * A requested first start that ends short of its claim - waiting for its
 * computer, a sign-in, setup or an update, or failed - keeps its asker's
 * go, so the ready sweep that later takes it never asks the first mate
 * again. Only once the dispatch ends: one that reached its claim has the
 * claim's starting line as its go and gets no second line.
 */
export function keepAskedGo<T>(
  core: CrewCore,
  taskId: string,
  options: { requested?: { by: "captain" | "firstmate" } },
  dispatch: Promise<T>,
): Promise<T> {
  const asker = options.requested?.by;
  if (!asker) return dispatch;
  return dispatch.finally(() => {
    const record = core.options.tasks.get(taskId);
    if (record?.status !== "open" || !firstStartTakesGo(record)) return;
    core.options.tasks.starts.recordGo(taskId, asker, REQUESTED_GO_LINES[asker], false);
  });
}
