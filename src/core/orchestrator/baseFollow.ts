import type { BatchRecord } from "@shared/batches";
import { LEFT_OUT_WORDS } from "../batches/combine";
import { builtOnVersions, versionsCarrying } from "../batches/line";
import type { TaskRecord } from "../storage/taskRecords";
import { TaskGraph } from "../tasks/taskGraph";
import { TaskService } from "../tasks/taskService";
import { git } from "../workspace/git";

/**
 * The part a task was built on (`shape.built_on`) and that part's newest
 * approved version, while the part is live, unmerged and approved to merge
 * (docs/task-graph.md, "Following the part under it"). `from` is the version
 * the task's recorded base names now. Undefined for a task built on no part,
 * or once that part merged, closed or lost its approval: those are the
 * batch line's and the idle ladder's other rules.
 */
export function newestBase(
  tasks: TaskService,
  record: Pick<TaskRecord, "shape"> | undefined,
): { task: TaskRecord; branch: string; from: string; newest: string } | undefined {
  const builtOn = tasks.graph.unmergedBuiltOn(record);
  if (!builtOn || TaskService.isClosed(builtOn.task)) return undefined;
  const approval = builtOn.task.delivery?.mergeAuthorization;
  if (!approval || !TaskGraph.approvedToMerge(builtOn.task)) return undefined;
  return {
    task: builtOn.task,
    branch: approval.target.branch,
    from: builtOn.head,
    newest: TaskGraph.newestApproved(approval),
  };
}

/**
 * Follow the part under a task at a version of the task the host observes
 * (docs/task-graph.md, "Following the part under it"): when `head` holds the
 * newest approved version of the part the task was built on, the task's
 * recorded base moves to that version through its one writer; when it does
 * not, the batch line's own words say why that version cannot merge, which
 * a merge card refuses with. Undefined when nothing stands in the way,
 * including a `head` this checkout does not hold, which the batch line
 * still checks when it combines.
 */
export async function followBase(
  tasks: TaskService,
  taskId: string,
  head: string,
  /** Each project's batch record: a version rebuilt on a batch that carries the part counts as built on it. */
  repos?: { get(repoId: string): { batch?: BatchRecord } | undefined },
): Promise<string | undefined> {
  const record = tasks.get(taskId);
  const base = newestBase(tasks, record);
  const builtOn = record?.shape?.built_on;
  if (!record?.repoDir || !base || !builtOn) return undefined;
  const held = await holds(record.repoDir, head, base.newest);
  if (held === null) return undefined;
  if (!held) {
    const batch = record.repoId ? repos?.get(record.repoId)?.batch : undefined;
    const carriers = batch
      ? versionsCarrying(batch, taskId, { taskId: base.task.id, head: base.newest })
      : [];
    for (const version of carriers)
      if (await holds(record.repoDir, head, version)) return undefined;
    return LEFT_OUT_WORDS.behindBase(base.newest);
  }
  if (base.newest !== base.from)
    tasks.placement.setBuiltOn(taskId, { ...builtOn, head: base.newest });
  return undefined;
}

/**
 * Whether `head` builds on `ancestor`; null when `head` is not a commit in
 * this checkout. A commit the checkout holds comes with every commit it
 * builds on, so an `ancestor` missing here is one `head` does not build on.
 */
async function holds(repoDir: string, head: string, ancestor: string): Promise<boolean | null> {
  const here = await git(repoDir, ["cat-file", "-e", `${head}^{commit}`]).then(
    () => true,
    () => false,
  );
  if (!here) return null;
  return git(repoDir, ["merge-base", "--is-ancestor", ancestor, head]).then(
    () => true,
    () => false,
  );
}

/**
 * Every version an approved change of `record` may have been built on, as
 * the record names them (docs/delivery-rigor.md, "Repairs"): the version of
 * the part it was built on that it started on and that part's pushed
 * versions, merged or not, and each batch or practice version its change
 * was rebuilt on (`builtOnVersions`). Which one an approved head holds is
 * git's to say (`approvedChangeBase`).
 */
export function approvedBaseCandidates(
  tasks: TaskService,
  record: TaskRecord,
  repos?: { get(repoId: string): { batch?: BatchRecord } | undefined },
): string[] {
  const part = tasks.graph.startedOn(record);
  const pushed = part
    ? (tasks.changeFor(part.task.id)?.versions ?? []).map((version) => version.head).reverse()
    : [];
  const batch = record.repoId ? repos?.get(record.repoId)?.batch : undefined;
  return [
    ...new Set([
      ...(part ? [part.head, ...pushed] : []),
      ...(batch ? builtOnVersions(batch, record.id) : []),
    ]),
  ];
}

/**
 * The version an approved change was built on, which its own difference is
 * read from: the nearest of the `candidates` the approved head holds and
 * where the approved head and `newBase` meet - the one each of the others
 * is an ancestor of. Where the approved head and `newBase` meet stands
 * alone when no candidate is held, or when two held ones are on separate
 * lines, since no one of them is then the change's own base.
 */
export async function approvedChangeBase(
  repoDir: string,
  approvedHead: string,
  newBase: string,
  candidates: readonly string[] = [],
): Promise<string> {
  const meet = await git(repoDir, ["merge-base", approvedHead, newBase]);
  const held: string[] = [meet];
  for (const sha of candidates)
    if (sha !== meet && (await holds(repoDir, approvedHead, sha))) held.push(sha);
  for (const sha of held) {
    let nearest = true;
    for (const other of held)
      if (other !== sha && !(await holds(repoDir, sha, other))) {
        nearest = false;
        break;
      }
    if (nearest) return sha;
  }
  return meet;
}
