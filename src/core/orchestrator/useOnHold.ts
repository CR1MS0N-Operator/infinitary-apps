import type { FmEvent } from "@shared/events";
import { said } from "@shared/i18n/said";
import { PLACEMENT_MODEL_WAIT, type PlacementWait, placementUseOnWait } from "@shared/placement";
import type { RouteResult } from "../routing/router";
import type { TaskRecord } from "../storage/taskRecords";
import type { CrewCore } from "./crewCore";
import type { TaskRuntime } from "./crewRuntime";

/**
 * The wait a task says when Use on (docs/subscriptions-tab.md, "Use on")
 * alone leaves it no model where it runs, as its routing read that
 * (`RouteResult.useOnOnly`): the model it names, matched as routing matches
 * it, or any model at all. Undefined otherwise, so a spent allowance or a
 * model no account serves keeps its own wait, or when the task has no
 * project to name.
 */
export function limitWaitFor(
  core: Pick<CrewCore, "options">,
  record: Pick<TaskRecord, "repoId" | "projectId">,
  routed: Pick<RouteResult, "useOnOnly"> | undefined,
): PlacementWait | undefined {
  if (!routed?.useOnOnly) return undefined;
  const project = projectName(core, record);
  return project ? placementUseOnWait(project) : undefined;
}

function projectName(
  core: Pick<CrewCore, "options">,
  record: Pick<TaskRecord, "repoId" | "projectId">,
): string | null {
  const name = record.repoId ? core.options.repos.projectOf(record.repoId)?.name : undefined;
  return name ?? record.projectId;
}

/** A task no model serves, not yet running, held by `heldForUseOn` when Use on left it none. */
export function heldWithNoModel(
  core: CrewCore,
  before: TaskRecord,
  routed: Pick<RouteResult, "useOnOnly" | "choice"> | undefined,
  ignoreAsk: boolean,
): boolean {
  if (!routed || routed.choice || core.tasks.has(before.id)) return false;
  return heldForUseOn(core, before, routed, ignoreAsk);
}

/**
 * A task that starts on no other account while Use on leaves it none
 * (`limitWaitFor`): it waits as a spent allowance does, naming the project
 * and where to allow one. `before` is the record as it stood before this
 * attempt cleared its wait, which says whether this wait was already said.
 */
export function heldForUseOn(
  core: CrewCore,
  before: TaskRecord,
  routed: Pick<RouteResult, "useOnOnly">,
  ignoreAsk: boolean,
): boolean {
  const wait = limitWaitFor(core, before, routed);
  if (!wait) return false;
  core.options.tasks.placement.waitForPlacement(before.id, ignoreAsk, wait.words, wait.said);
  if (before.shape?.placement_wait?.words === wait.words)
    core.options.tasks.placement.setPlacementWait(before.id, before.shape.placement_wait);
  else core.placement.sayAutomaticWait(before, wait);
  core.facts.broadcastCrewCounts();
  return true;
}

/**
 * Whether the account a task's conversation is bound to leaves its project
 * out of its Use on now: this Mac's by its id, a computer's by its key
 * (`accountKey`). A limit changed while the conversation was open takes hold
 * at its next turn and its next reopen, never only at its next start.
 */
export function boundLeftOut(
  core: Pick<CrewCore, "options" | "ladder">,
  taskId: string,
  accountId: string | undefined,
): boolean {
  return accountLeftOut(core, taskId, core.ladder.accountOf(taskId) ?? accountId);
}

/**
 * Whether `accountId`, as `allowsTask` reads it - this Mac's by its id, a
 * computer's by its key - leaves the task's project out of its Use on. An
 * id a computer gave its own account names none of this Mac's, so it is
 * checked where that computer binds it (`bindHere`).
 */
export function accountLeftOut(
  core: Pick<CrewCore, "options">,
  taskId: string,
  accountId: string | undefined,
): boolean {
  return (
    accountId !== undefined && core.options.accounts?.allowsTask?.(accountId, taskId) === false
  );
}

/** The wait a reopen says when `boundLeftOut`: the Use on wait naming its project, or the model wait. */
export function boundLeftOutWait(
  core: Pick<CrewCore, "options">,
  record: Pick<TaskRecord, "repoId" | "projectId">,
): PlacementWait {
  const project = projectName(core, record);
  return project ? placementUseOnWait(project) : { kind: "model", words: PLACEMENT_MODEL_WAIT };
}

/** The feed line a conversation that lets go for `boundLeftOut` says once, naming its wait. */
export function boundLeftOutNote(
  core: Pick<CrewCore, "options">,
  record: Pick<TaskRecord, "id" | "title" | "repoId" | "projectId">,
): FmEvent {
  const wait = boundLeftOutWait(core, record);
  return {
    type: "firstmate_note",
    taskId: record.id,
    text: `"${record.title}": ${wait.words}`,
    ...(wait.said ? { said: said("placeTaskWait", { title: record.title, wait: wait.said }) } : {}),
  };
}

/** Says a let-go task's Use on wait (`releaseLeftOut`) once, when its reopen finds no allowed account. */
export function sayLeftOutOnce(
  core: Pick<CrewCore, "options" | "sessions" | "moves">,
  record: Pick<TaskRecord, "id" | "title" | "repoId" | "projectId">,
): void {
  if (core.sessions.leftOutUnsaid.delete(record.id) && core.moves.firstUseOnWait(record.id))
    core.options.broadcastEvent(boundLeftOutNote(core, record));
}

/**
 * Lets go of a conversation whose account's Use on leaves its project out, as
 * this home (`boundLeftOut`) or the computer holding it (`UseOnRefusal`) read
 * that, so no turn goes to it again: the lane's reopen binds an allowed
 * account or waits. Letting go says nothing yet: the wait is said once that
 * reopen finds no allowed account (`CrewSessions.leftOutUnsaid`).
 */
export function releaseLeftOut(core: CrewCore, task: TaskRuntime): void {
  core.sessions.releaseSession(task);
  if (core.tasks.get(task.id) === task) core.tasks.delete(task.id);
  core.sessions.leftOutUnsaid.add(task.id);
}

/** Ends the turn with its words unspent, as an unopened conversation's, then lets go (`releaseLeftOut`). */
export function endTurnLeftOut(core: CrewCore, task: TaskRuntime): void {
  task.turn.hold({ unstarted: true, notOpen: true });
  releaseLeftOut(core, task);
}
