import { cardAnswerer } from "@shared/cards";
import type { TaskView } from "@shared/tasks";
import { crewStatusOf } from "../../character/crew/crewSignal";
import type { StackEntry } from "../stack";

/**
 * Whether a crewmate is working on a stage entry's task now, which its list
 * row shows as an orange dot (INF-9455): a card whose crewmate answers it
 * (`cardAnswerer`), or a task's held view (browser, crewmate tab or record).
 * First-mate rows never light here.
 */
export function entryCrewmateWorking(
  entry: Pick<StackEntry, "author" | "taskId" | "replies" | "answeredBy"> &
    Partial<Pick<StackEntry, "browserTaskId" | "crewmateTaskId" | "recordTaskId">>,
  crewActivity: Readonly<Record<string, TaskView["activity"]>>,
): boolean {
  const taskId =
    cardAnswerer(entry) === "crewmate"
      ? entry.taskId
      : (entry.browserTaskId ?? entry.crewmateTaskId ?? entry.recordTaskId);
  return taskId !== undefined && crewStatusOf(crewActivity[taskId] ?? null) === "working";
}

/**
 * Whether the one who answers a stage entry is working now, which its thread
 * shows as the working row: the first mate on a card it wrote or answers,
 * the app's own cards it answers included. A browser view has no author of its own: the
 * request docked beside its page is its task's crewmate's, so that
 * crewmate's work is what it shows (docs/task-browser.md, "The request
 * beside the page").
 */
export function entryWorking(
  entry: Pick<StackEntry, "author" | "taskId" | "browserTaskId" | "replies" | "answeredBy">,
  firstmateBusy: boolean,
  crewActivity: Readonly<Record<string, TaskView["activity"]>>,
): boolean {
  if (entry.author === "firstmate" || cardAnswerer(entry) === "firstmate") return firstmateBusy;
  const taskId = cardAnswerer(entry) === "crewmate" ? entry.taskId : entry.browserTaskId;
  return taskId !== undefined && crewStatusOf(crewActivity[taskId] ?? null) === "working";
}
