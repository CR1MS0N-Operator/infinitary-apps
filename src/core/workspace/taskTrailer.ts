import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative as relativeTo } from "node:path";
import { git } from "./git";

/**
 * Commit-to-task provenance (the environment contract's second half): every
 * commit on a task branch carries the `Infinitary-Task` trailer, so
 * `git log` alone traces a commit back to the task that made it, without
 * the app's record.
 *
 * The mechanism is a repository hook rather than instructions, because the
 * trailer must land on whatever commits the branch takes - the crewmate's
 * own `git commit`, an amend, a merge resolution - without relying on any
 * committer remembering it. A `prepare-commit-msg` hook the host installs
 * in the hooks folder the repository runs them from reads the existing
 * per-branch mark (`branch.<name>.infinitaryTask` or `.infinitaryTaskKey`,
 * `taskBranches.ts`) and appends the trailer with `git interpret-trailers`,
 * which appends nothing twice. The host's own git never runs hooks
 * (`git.ts`), so nothing it writes is affected.
 *
 * A repository's common `hooks` folder is shared by every one of its working
 * copies, the main folder included, but the hook writes nothing on a branch
 * with no task mark, so the captain's own branches never gain a trailer. A
 * repository that sets `core.hooksPath` decides that itself: an absolute
 * path is the same for every working copy, a relative one is read against
 * each, so the folder may belong to one working copy alone.
 * A repository that already runs its own `prepare-commit-msg` keeps it: the
 * installer chains, never overwrites, and renames nobody else's file - the
 * chain calls the original in place. A chained hook that fails still decides
 * the commit, exactly as git's own hook would: git abandons the commit and
 * the trailer goes with it, so provenance never turns a refused commit into
 * an accepted one, nor the reverse.
 * A repository that moves its hooks with `core.hooksPath` (husky and its
 * peers) has them installed where that setting points; a folder inside the
 * working copy is left untouched and reported, since writing there would put
 * our own file into the crewmate's next commit. Any folder the hook cannot
 * be written into is reported the same way and never thrown from, because
 * the install runs inside the task's provisioning and provenance must not be
 * what stops a task from starting.
 */

/** The trailer every task commit carries. */
export const TASK_TRAILER = "Infinitary-Task";

/** The per-branch git setting that names the task's human key beside its id. */
export const TASK_KEY_MARK = "infinitaryTaskKey";

const OUR_HOOK_NAME = "prepare-commit-msg";
const CHAINED_NAME = "prepare-commit-msg.infinitary-chained";

/**
 * The hook script: chain the repository's own hook when one exists, then
 * append the task trailer. POSIX sh only; git guarantees `$GIT_DIR` in a
 * hook, and `--path-format=absolute` keeps paths right inside a linked
 * working copy.
 */
const HOOK_SCRIPT = `#!/bin/sh
# Infinitary commit provenance: appends the task trailer on task branches.
# Chains the repository's own prepare-commit-msg when one exists.
hook_dir=$(cd "$(dirname "$0")" && pwd)
chained="$hook_dir/${CHAINED_NAME}"
status=0
if [ -x "$chained" ]; then
  "$chained" "$@" || status=$?
fi
branch=$(git symbolic-ref --quiet --short HEAD 2>/dev/null) || exit $status
task=$(git config --get "branch.$branch.infinitarytaskkey" 2>/dev/null)
if [ -z "$task" ]; then
  task=$(git config --get "branch.$branch.infinitarytask" 2>/dev/null)
fi
[ -n "$task" ] || exit $status
git interpret-trailers --in-place --if-exists doNothing \\
  --trailer "${TASK_TRAILER}: $task" "$1" 2>/dev/null || true
exit $status
`;

/** Whether `path` is `folder` itself or sits under it. */
function isInside(path: string, folder: string): boolean {
  const relative = relativeTo(folder, path);
  return relative === "" || (!relative.startsWith("..") && !isAbsolute(relative));
}

/**
 * Why a repository's commits will not name their task: no repository to hook
 * at all, a hooks folder inside the working copy, or one the hook cannot be
 * written into - `/dev/null`, the usual way to switch hooks off, is a file.
 */
export type TrailerGap = "no-repository" | "inside-working-copy" | "not-a-folder" | "unwritable";

/** What an install did: hooks in place, or the gap a person has to hear. */
export type TrailerInstall =
  | { installed: true }
  | { installed: false; gap: TrailerGap; hooksDir: string };

/** The script is written exactly once per content; anything else on disk is left alone. */
function chainedHookPath(hooksDir: string): string {
  return join(hooksDir, CHAINED_NAME);
}

/**
 * Installs the provenance hook in the hooks folder `worktreeOrRepoDir`'s
 * repository runs them from (`core.hooksPath` when it sets one), chaining any
 * `prepare-commit-msg` hook already there. A hooks folder inside the working
 * copy - a generated one such as husky's - is never written: that file would
 * join the crewmate's commits, so the gap is reported instead.
 * Idempotent: an up-to-date installation is left alone, a chained user hook
 * is never copied twice, and a hook of the captain's own that sits under
 * our name untouched since before chaining existed is not overwritten.
 * Never throws: it answers the gap instead, which the caller records where
 * a person reads it.
 */
export async function installTaskTrailerHook(worktreeOrRepoDir: string): Promise<TrailerInstall> {
  const hooksDir = await git(
    worktreeOrRepoDir,
    ["rev-parse", "--path-format=absolute", "--git-path", "hooks"],
    { withOwnHooks: true },
  ).catch(() => "");
  if (!hooksDir) return { installed: false, gap: "no-repository", hooksDir: "" };
  const top = await git(worktreeOrRepoDir, [
    "rev-parse",
    "--path-format=absolute",
    "--show-toplevel",
  ]).catch(() => "");
  // The git directory's own hooks folder is not the crewmate's to commit; a
  // husky-generated folder beside the sources is. Only the latter is refused.
  const gitDir = await git(
    worktreeOrRepoDir,
    ["rev-parse", "--path-format=absolute", "--git-common-dir"],
    { withOwnHooks: true },
  ).catch(() => "");
  if (top && isInside(hooksDir, top) && !(gitDir && isInside(hooksDir, gitDir)))
    return { installed: false, gap: "inside-working-copy", hooksDir };
  // A `core.hooksPath` may name anything, `/dev/null` included, so the folder
  // is probed rather than assumed: `mkdirSync` on a file throws EEXIST, and
  // this call sits inside the task's provisioning. The probe may throw too, on
  // a symlink loop or a folder its parent will not let it read, so it is
  // guarded with the write it protects.
  try {
    const present = statSync(hooksDir, { throwIfNoEntry: false });
    if (present && !present.isDirectory())
      return { installed: false, gap: "not-a-folder", hooksDir };
    mkdirSync(hooksDir, { recursive: true });
    installIn(hooksDir);
  } catch {
    return { installed: false, gap: "unwritable", hooksDir };
  }
  return { installed: true };
}

/** Writes the hook, chaining whatever the repository already runs there. */
function installIn(hooksDir: string): void {
  const hookPath = join(hooksDir, OUR_HOOK_NAME);
  const chainedPath = chainedHookPath(hooksDir);
  const existing = existsSync(hookPath) ? readFileSync(hookPath, "utf8") : null;
  if (existing === HOOK_SCRIPT) return;
  // i18n-exempt: the hook's own shebang line, compared as text, never shown to a person
  if (existing !== null && !existing.startsWith("#!/bin/sh\n# Infinitary commit provenance")) {
    // The repository's own hook: chain it in place, once, exactly as it is.
    if (!existsSync(chainedPath) || readFileSync(chainedPath, "utf8") !== existing) {
      writeFileSync(chainedPath, existing, { mode: 0o755 });
      chmodSync(chainedPath, 0o755);
    }
  }
  writeFileSync(hookPath, HOOK_SCRIPT, { mode: 0o755 });
  chmodSync(hookPath, 0o755);
}

/**
 * Marks the task's human key on its branch beside the id (`taskBranches.ts`),
 * which the provenance hook prefers for the trailer.
 */
export async function markTaskBranchKey(
  repoDir: string,
  branch: string,
  taskKey: string,
): Promise<void> {
  await git(repoDir, ["config", `branch.${branch}.${TASK_KEY_MARK}`, taskKey]);
}

/**
 * Appends the task trailer to `message` unless it is already there, for the
 * host's own commits, which never run hooks. Kept text-exact: one blank
 * line, then the trailer.
 */
export function withTaskTrailer(message: string, taskKey: string): string {
  if (new RegExp(`^${TASK_TRAILER}: .+$`, "m").test(message)) return message;
  const rest = message.replace(/\s+$/, "");
  return rest ? `${rest}\n\n${TASK_TRAILER}: ${taskKey}` : `${TASK_TRAILER}: ${taskKey}`;
}
