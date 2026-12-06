import * as m from "@shared/i18n/messages.generated";
import type { TaskService } from "../tasks/taskService";
import { taskRemoteName } from "../workspace/git";
import type { TrailerGap } from "../workspace/taskTrailer";
import type { WorktreeAcquisition } from "../workspace/workspaceService";

/**
 * The timeline line a dispatch leaves about its working copy: reused warm
 * from the pool or made new, and the commit it starts from. A failed
 * refresh of the default branch is said, never hidden - the task still
 * starts, from what this machine last saw. `where` names the computer that
 * made the copy, when it is not this one.
 */
export function worktreeText(
  acquired: WorktreeAcquisition,
  where?: string,
  branch?: string,
): string {
  const on = where ? ` on ${where}` : "";
  const copy =
    acquired.source === "pool"
      ? `a warm working copy was reused${on}`
      : `a new working copy was made${on}`;
  const { base } = acquired;
  const prefix = branch ? `${taskRemoteName(branch)}/` : "";
  const ref = prefix && base.ref.startsWith(prefix) ? base.ref.slice(prefix.length) : base.ref;
  switch (base.fetch) {
    case "fetched":
      return `${copy}, starting from the latest ${ref}`;
    case "failed":
      return `${copy}; ${ref} could not be refreshed (${base.fetchError ?? "unknown error"}), so it starts from the last one this machine saw`;
    case "none":
      return `${copy}, starting from ${ref === "HEAD" ? "the project's current commit" : ref}`;
  }
}

/**
 * The timeline line a task leaves when its repository's commits will not name
 * it (`taskTrailer.ts`): the hook could not be installed, so `git log` alone
 * stops tracing them back. A person reads it, so its words are the catalog's.
 * Every place that makes a working copy calls this, so the line and the typed
 * fact beside it are written one way wherever a copy lands without the hook.
 */
export function recordTrailerGap(tasks: TaskService, taskId: string, gap: TrailerGap): void {
  tasks.note(taskId, m.taskNoteTrailerGap(), { news: false, data: { trailerGap: gap } });
}
