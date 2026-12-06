import { placementModelFullWait } from "@shared/placement";
import type { TaskRecord } from "../storage/taskRecords";
import type { CrewCore } from "./crewCore";

/**
 * A cap on how many crewmate turns one model runs at once (the captain's
 * words: "limit devin ... to a max amount of concurrent workers through that
 * single subscription/api and model ... so that we can still use Devin
 * heavily"). The number is saved per offering with the slot record and edited
 * on the model's row in Settings → Intelligence → Models, or on its line in a
 * custom connection.
 *
 * It is enforced in the one place a start claims its task, so a model at its
 * cap starts nothing: the task waits in words, and the sweep that a turn's
 * end runs starts it once a seat frees. Nothing is ever preempted - a
 * running turn keeps its seat, the shape `TASK_BROWSERS_MAX` already takes.
 */

/** What one live turn occupies, as the cap counts a seat. */
type Seat = { taskId: string; provider: string; id: string };

/**
 * The seats starts in flight hold: each start that claimed its record and has
 * not opened a session yet, by the model it is about to open. Two of those on
 * one model at its cap would otherwise pass together, since neither has a
 * session to count. The reservation is let go the moment the session exists,
 * so no seat is ever counted twice, and it is lost on restart as any start in
 * flight is.
 */
export class CapSeats {
  private readonly heldSeats = new Map<string, { provider: string; id: string }>();
  get held(): ReadonlyMap<string, { provider: string; id: string }> {
    return this.heldSeats;
  }
  reserve(taskId: string, model: { provider: string; id: string }): void {
    this.heldSeats.set(taskId, { provider: model.provider, id: model.id });
  }
  release(taskId: string): void {
    this.heldSeats.delete(taskId);
  }
  /**
   * Runs `start`, letting the task's seat go whatever comes of it: a start
   * that opens its session, fails, or is cut by a quit leaves no seat behind.
   */
  whileHeld<T>(taskId: string, start: () => Promise<T>): Promise<T> {
    return start().finally(() => this.release(taskId));
  }
}

/**
 * Every turn in flight, by the model its session opened on - the one routing
 * chose, made fact at the open - so a turn that moved counts where it really
 * runs.
 *
 * A start that has claimed its record and not yet opened its session holds no
 * runtime to count: its claim reserves a seat instead (`CapSeats`).
 */
function seats(core: Pick<CrewCore, "tasks" | "starts">): Seat[] {
  const held: Seat[] = [];
  for (const task of core.tasks.values()) {
    const model = task.session?.modelRef();
    if (!model) continue;
    if (!task.turn.busy && !task.session?.isStreaming()) continue;
    held.push({ taskId: task.id, provider: model.provider, id: model.id });
  }
  // A reserved start counts even once its runtime exists: a registered
  // crewmate holds no session until it opens one, and `modelRef` is what
  // tells the two apart.
  for (const [taskId, model] of core.starts.capSeats.held) {
    if (core.tasks.get(taskId)?.session) continue;
    held.push({ taskId, provider: model.provider, id: model.id });
  }
  return held;
}

/**
 * The turns already running on this offering, not counting the task asking:
 * a task whose start is in flight never counts itself, so the one start that
 * filled the last seat is never held by its own seat.
 */
export function turnsOn(
  core: Pick<CrewCore, "tasks" | "starts">,
  model: { provider: string; id: string },
  taskId: string,
): number {
  return seats(core).filter(
    (seat) => seat.taskId !== taskId && seat.provider === model.provider && seat.id === model.id,
  ).length;
}

/**
 * A task whose model already runs the most turns it may: it waits, naming the
 * model and how many it runs, and no running turn is paused to make room.
 * `before` is the record as it stood before this attempt cleared its wait,
 * which says whether the wait was already said.
 *
 * The cap is read here rather than by routing, so a start a pin or a name
 * answers waits the same way as one the ladder chose.
 */
export function heldForModelCap(
  core: CrewCore,
  before: TaskRecord,
  routed: { choice?: { provider: string; id: string } } | undefined,
  ignoreAsk: boolean,
): boolean {
  const model = routed?.choice;
  if (!model) return false;
  const cap = core.options.modelCap?.(model);
  if (cap === undefined) return false;
  const running = turnsOn(core, model, before.id);
  if (running < cap) return false;
  const name = core.options.modelName?.(model) ?? `${model.provider}/${model.id}`;
  const wait = placementModelFullWait(name, running);
  core.options.tasks.placement.waitForPlacement(before.id, ignoreAsk, wait.words, wait.said);
  if (before.shape?.placement_wait?.words === wait.words)
    core.options.tasks.placement.setPlacementWait(before.id, before.shape.placement_wait);
  else core.placement.sayAutomaticWait(before, wait);
  core.facts.broadcastCrewCounts();
  return true;
}
