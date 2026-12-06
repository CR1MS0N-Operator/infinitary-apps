import { assignedToFirstmate } from "@shared/routingPolicy";
import type { TaskRecord } from "../storage/taskRecords";
import type { TaskService } from "./taskService";

/**
 * How the first mate closes a task assigned to it (docs/task-graph.md, "A
 * task assigned to the first mate"), said once for every place that serves
 * it: the hand-off wake and answer, the context row, DoneClose's refusal and
 * the settled wake's after-merge words.
 */
// i18n-exempt: served to the first mate's model, never shown to a person
export const FIRSTMATE_TASK_CLOSE_WORDS =
  "Do it with your own tools, then close it with settle_task done, why finished, with evidence of what you changed and what shows it, and a closing sentence naming it; drop it with update_task drop and a reason when other work covers it.";

/**
 * Whether a task assigned to the first mate is still its to do. Such a task
 * stays open until it closes, whether or not a start handed it over
 * (`TaskStarts.handToFirstmate`).
 */
export function liveFirstmateTask(record: TaskRecord): boolean {
  return assignedToFirstmate(record) && record.kind === "work" && record.status === "open";
}

/**
 * Every live task assigned to the first mate, oldest first: its context and
 * Heartbeat's standing list read them.
 */
export function liveFirstmateTasks(tasks: TaskService): TaskRecord[] {
  return tasks
    .listOpen()
    .filter(liveFirstmateTask)
    .sort((a, b) => a.createdAt - b.createdAt);
}
