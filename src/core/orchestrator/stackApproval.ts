import type { BatchChange, BatchRecord } from "@shared/batches";
import type { RepoView } from "@shared/repos";
import { declarationsOf } from "../batches/line";
import type { StackReplay } from "../batches/stackReplay";
import { forgeLocationOf } from "../forge";
import type { MergeAuthorization, TaskRecord } from "../storage/taskRecords";
import type { TaskService } from "../tasks/taskService";
import { candidateHead, guidanceHold } from "./mergeAuthorization";
import { mergesInOwnBatch } from "./workShape";

type ApprovedStackBase = NonNullable<MergeAuthorization["stackBase"]>;

/**
 * Whether a kept approval was given at the project's current address, or at a
 * former one the project has since moved from.
 */
export function approvedWhere(
  kept: Pick<MergeAuthorization, "target">,
  repo: RepoView,
): true | "former-address" {
  const location = forgeLocationOf(repo);
  const { target } = kept;
  return target.repoId === repo.id &&
    target.host === location.host &&
    target.owner === location.owner &&
    target.name === location.name
    ? true
    : "former-address";
}

function ownApproval(task: TaskRecord, repo: RepoView, head: string) {
  const entry = task.delivery?.mergeAuthorization;
  if (
    entry?.status !== "standing" ||
    entry.review ||
    approvedWhere(entry, repo) !== true ||
    entry.undecided ||
    Object.keys(guidanceHold(entry)).length ||
    task.repoId !== repo.id ||
    task.branch !== entry.target.branch ||
    task.status !== "active" ||
    task.delivery?.unpushed ||
    (!!task.delivery?.headSha && task.delivery.headSha !== head) ||
    !mergesInOwnBatch(task, repo) ||
    candidateHead(entry) !== head
  )
    return undefined;
  return entry;
}

export function originalStackBase(
  tasks: TaskService,
  task: TaskRecord,
  repo: RepoView,
  child: string,
): ApprovedStackBase | undefined {
  if (!mergesInOwnBatch(task, repo) || task.repoId !== repo.id) return undefined;
  const under = tasks.graph.unmergedBuiltOn(task);
  if (!under || under.task.branch !== under.branch) return undefined;
  const approval = ownApproval(under.task, repo, under.head);
  if (!approval) return undefined;
  const entry = batchEntry(repo.batch, under.task.id, under.head);
  if (
    !entry ||
    entry.branch !== under.branch ||
    entry.admission?.approval !== approval.id ||
    (repo.batch && declarationsOf(repo.batch, entry).length > 0) ||
    entry.heldBase ||
    entry.fork ||
    (!entry.after && entry.base)
  )
    return undefined;
  const base = entry.onBatch?.head ?? entry.admission.base;
  if (approval.lineage.length && approval.lineage.at(-1)?.newBase !== base) return undefined;
  return {
    child,
    task: under.task.id,
    branch: under.branch,
    permission: approval.id,
    head: under.head,
    base,
  };
}

function batchEntry(batch: BatchRecord | undefined, taskId: string, head: string) {
  return [...(batch?.open?.members ?? []), ...(batch?.line ?? [])].find(
    (c) => c.taskId === taskId && c.head === head,
  );
}

/** Only steps inside the same permission can connect the two observed admissions. */
function replaySteps(approval: MergeAuthorization, binding: ApprovedStackBase) {
  let head = approval.approvedHead;
  let started = head === binding.head;
  const seen = new Set([head]);
  const steps: StackReplay["steps"] = [];
  for (const step of approval.lineage) {
    if (
      step.fromHead !== head ||
      seen.has(step.toHead) ||
      (step.impact !== "none" && step.impact !== "conflict-only")
    )
      return undefined;
    head = step.toHead;
    seen.add(head);
    if (started) steps.push({ head, base: step.newBase });
    started ||= head === binding.head;
  }
  return started && steps.length ? steps : undefined;
}

export function stackReplayFor(
  tasks: TaskService,
  repo: RepoView,
  child: BatchChange,
  parent: BatchChange,
): StackReplay | undefined {
  if (
    !child.admission ||
    !parent.admission ||
    child.after !== parent.taskId ||
    child.base !== parent.branch ||
    (repo.batch && declarationsOf(repo.batch, child).length > 0) ||
    child.fork ||
    child.onBatch ||
    child.heldBase ||
    (repo.batch && declarationsOf(repo.batch, parent).length > 0) ||
    parent.fork ||
    parent.heldBase ||
    (!parent.after && parent.base)
  )
    return undefined;
  const childTask = tasks.get(child.taskId);
  const parentTask = tasks.get(parent.taskId);
  const ca = childTask && ownApproval(childTask, repo, child.head);
  const pa = parentTask && ownApproval(parentTask, repo, parent.head);
  const old = child.admission.parent;
  if (
    !ca ||
    !pa ||
    !old ||
    ca.id !== child.admission.approval ||
    ca.target.branch !== child.branch ||
    pa.target.branch !== parent.branch ||
    !ca.stackBase ||
    ca.stackBase.permission !== old.permission ||
    (ca.approvedHead === child.head
      ? ca.stackBase.child !== child.head ||
        ca.stackBase.task !== old.task ||
        ca.stackBase.branch !== old.branch ||
        ca.stackBase.head !== old.head ||
        ca.stackBase.base !== old.base
      : ca.lineage.at(-1)?.newBase !== old.head) ||
    childTask?.shape?.built_on?.branch !== old.branch ||
    old.child !== child.head ||
    old.task !== parent.taskId ||
    old.branch !== parent.branch ||
    old.permission !== pa.id ||
    parent.admission.approval !== pa.id ||
    child.admission.base !== old.head ||
    childTask?.shape?.built_on?.head !== old.head ||
    tasks.graph.startedOn(childTask)?.task.id !== parent.taskId
  )
    return undefined;
  const steps = replaySteps(pa, old);
  if (!steps || steps.at(-1)?.base !== (parent.onBatch?.head ?? parent.admission.base))
    return undefined;
  return { original: { head: old.head, base: old.base }, steps };
}

/** The admission and its range are bound to this candidate, not to a later branch reading. */
export function admittedStack(
  tasks: TaskService,
  task: TaskRecord | undefined,
  repo: RepoView,
  branch: string,
  head: string,
  rangeBase: string,
): BatchChange["admission"] {
  const builtOn = tasks.graph.startedOn(task);
  const permission = task && ownApproval(task, repo, head);
  const last = permission?.lineage.at(-1);
  const initial = permission?.stackBase;
  const rebound =
    last?.toHead === head && last?.newBase === builtOn?.head && task && builtOn
      ? originalStackBase(tasks, task, repo, head)
      : undefined;
  const parent =
    initial?.child === head
      ? initial
      : rebound?.permission === initial?.permission
        ? rebound
        : undefined;
  return permission && permission.target.branch === branch
    ? {
        approval: permission.id,
        base: parent?.head ?? builtOn?.head ?? rangeBase,
        ...(parent ? { parent } : {}),
      }
    : undefined;
}
