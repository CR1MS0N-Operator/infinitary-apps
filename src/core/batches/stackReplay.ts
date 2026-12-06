import type { BatchChange } from "@shared/batches";
import { APP_GIT_IDENTITY, git, REMOTE_TIMEOUT_MS } from "../workspace/git";

const CONFLICT = 1;
type Endpoint = { head: string; base: string };
export type StackReplay = { original: Endpoint; steps: Endpoint[] };

/**
 * A commit with `ours`'s tree whose only parent is `base`, so merging a
 * branch built on `base` onto it applies just that branch's difference from
 * `base`, as a cherry-pick does: their merge base is `base` itself. It needs
 * no newer git than `merge-tree --write-tree` does.
 */
export async function rebased(repoDir: string, ours: string, base: string): Promise<string> {
  return git(repoDir, [
    ...APP_GIT_IDENTITY,
    "commit-tree",
    `${ours}^{tree}`,
    "-p",
    base,
    "-m",
    "batch",
  ]);
}

export async function mergedTree(
  repoDir: string,
  ours: string,
  theirs: string,
): Promise<string | null> {
  try {
    return await git(repoDir, ["merge-tree", "--write-tree", "--no-messages", ours, theirs]);
  } catch (caught) {
    if ((caught as { code?: unknown }).code === CONFLICT) return null;
    throw caught;
  }
}

/** Intermediate bases without an admission of their own need an independent default-branch boundary. */
export async function verifiedStackReplay(
  dir: string,
  child: string,
  replay: StackReplay,
  defaultTip: string,
): Promise<boolean> {
  if (!replay.steps.length) return false;
  const exact = (sha: string) => /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(sha);
  if (
    ![
      child,
      replay.original.head,
      replay.original.base,
      ...replay.steps.flatMap((s) => [s.head, s.base]),
    ].every(exact)
  )
    return false;
  try {
    let previous = replay.original;
    await git(dir, ["merge-base", "--is-ancestor", previous.base, previous.head]);
    await git(dir, ["merge-base", "--is-ancestor", previous.head, child]);
    for (const [index, next] of replay.steps.entries()) {
      if (
        index < replay.steps.length - 1 &&
        (await git(dir, ["merge-base", "--all", next.head, defaultTip])) !== next.base
      )
        return false;
      await git(dir, ["merge-base", "--is-ancestor", next.base, next.head]);
      const actual = await mergedTree(
        dir,
        await rebased(dir, next.base, previous.base),
        previous.head,
      );
      if (actual !== (await git(dir, ["rev-parse", `${next.head}^{tree}`]))) return false;
      previous = next;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * An interrupted remote read says nothing about the branch. Abort the combine
 * so the next pass reads again without leaving a change out for a slow remote.
 */
export function unread(caught: unknown): null {
  if ((caught as { killed?: unknown }).killed === true) throw caught;
  return null;
}

/** One remote advertisement rechecks the exact carrier refs together, including a fork's pull ref. */
export async function stackRefsStand(
  dir: string,
  remote: string,
  entries: readonly Pick<BatchChange, "head" | "branch" | "fork" | "number">[],
  timeoutMs = REMOTE_TIMEOUT_MS,
) {
  const refs = entries.map((c) =>
    c.fork === undefined ? `refs/heads/${c.branch}` : `refs/pull/${c.number}/head`,
  );
  try {
    const rows = (
      await git(dir, ["ls-remote", "--refs", "--", remote, ...refs], {
        env: { GIT_TERMINAL_PROMPT: "0" },
        timeoutMs,
      })
    ).split("\n");
    const advertised = new Set(rows);
    return entries.every((c, i) => advertised.has(`${c.head}\t${refs[i]}`));
  } catch (caught) {
    unread(caught);
    return false;
  }
}
