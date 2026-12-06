import {
  type BatchChange,
  type BatchMember,
  type BatchRecord,
  repairTrialOf,
} from "@shared/batches";
import type { RepoView } from "@shared/repos";
import type { BatchesOptions } from "./batches";
import { type StackReplay, stackRefsStand } from "./stackReplay";

export type StackDisposition = "carry" | "wait" | "recover" | "rebuild";

/** Excludes story text, dates and generated practice SHAs: none changes the selected deltas. */
export function stackPracticeKey(
  record: BatchRecord,
  replay: (child: BatchChange, parent: BatchChange) => StackReplay | undefined,
  approved: (change: BatchChange) => boolean,
  merged: (task: string) => string | undefined,
) {
  const open = record.open;
  const rs = record.repairSet;
  const trial = repairTrialOf(record);
  const entries = [...(open?.members ?? []), ...record.line];
  return JSON.stringify([
    open?.head,
    !!open?.stale,
    open?.hold?.head,
    open?.hold?.reason,
    trial?.head,
    rs?.awaits,
    rs?.passed?.head,
    open?.members.length,
    record.rebuilds?.map((r) => [r.taskId, r.head, r.members, r.merged]),
    entries.map((c) => {
      const parent = c.after && entries.find((p) => p.taskId === c.after);
      return [
        c.taskId,
        c.head,
        c.branch,
        c.base,
        c.after,
        c.after && merged(c.after),
        c.heldBase,
        c.fork,
        c.admission,
        c.onBatch,
        approved(c),
        parent && replay(c, parent),
      ];
    }),
    record.receipts.map((c) => [c.taskId, c.head]),
    rs?.fixes.map((f) => [f.taskId, f.boundCommit, f.base, f.approved, f.refusal?.head]),
    rs?.sentBack,
    rs?.members.map((m) => [m.taskId, m.head, m.refusal?.head]),
  ]);
}

/** Recheck permissions after asynchronous Git and forge reads; an identical SHA can receive a different approval. */
export function stackStands(
  options: Pick<BatchesOptions, "stackReplay" | "approved">,
  repo: RepoView,
  members: readonly BatchMember[],
): boolean {
  return members.every((child, index) => {
    if (!child.appliedParent) return true;
    const parent = members
      .slice(0, index)
      .find((c) => c.taskId === child.after && c.head === child.appliedParent);
    return (
      !!parent &&
      !!options.stackReplay?.(repo, child, parent) &&
      members.slice(0, index + 1).every((c) => options.approved(c.taskId, c.head, repo) === true)
    );
  });
}

/** Check advertised refs before the last synchronous permission check, never on the idle sweep. */
export async function stackReady(
  options: BatchesOptions,
  repo: RepoView,
  members: readonly BatchMember[],
) {
  const last = members.findLastIndex((c) => c.appliedParent !== undefined);
  return (
    last === -1 ||
    ((await stackRefsStand(repo.path, repo.origin ?? "origin", members.slice(0, last + 1))) &&
      stackStands(options, repo, members))
  );
}
