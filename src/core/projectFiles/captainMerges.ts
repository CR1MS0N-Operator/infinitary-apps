import type { ChangeRecord } from "@shared/change";

/**
 * The commits the captain's own merge clicks put on a repository's default
 * branch, from the change records' receipts (docs/project-files.md, "Which
 * text runs"): a merged receipt the captain's click wrote names its commit.
 * A merge the app made on its own, by the project's autonomy, carries no
 * `by`, and a discarded or closed change landed nothing.
 */
export function captainMergeCommits(
  changes: readonly Pick<ChangeRecord, "repoId" | "receipt">[],
  repoId: string,
): string[] {
  return changes.flatMap((change) =>
    change.repoId === repoId &&
    change.receipt?.outcome === "merged" &&
    change.receipt.by === "captain" &&
    change.receipt.sha
      ? [change.receipt.sha]
      : [],
  );
}
