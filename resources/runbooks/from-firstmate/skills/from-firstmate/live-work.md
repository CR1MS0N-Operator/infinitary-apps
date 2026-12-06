# Work in flight and work that exists only here

A kunchenguid/firstmate home is rarely at rest.
Agents may be working in it now, and its clones and worktrees may hold the only copy of unfinished work.
Read this before you say anything about a clone, a worktree or a task in flight.

## Is kunchenguid/firstmate running?

These are reads, and none of them changes anything:

- `state/<id>.meta` exists: kunchenguid/firstmate holds a live task with that id.
- `state/.last-watcher-beat` was modified in the last few minutes (`stat`): its watcher is running.
- `state/.afk` exists: the captain left it supervising while away.

Do not attach to, list or query its session backend: some of those commands start a server or change a view.
Say on your card whether kunchenguid/firstmate was running and when you read its records.
A running kunchenguid/firstmate does not stop the move; it changes what you offer ("Work in flight").

## Work that exists only here

For each clone, and for each worktree a live record names, gather with read-only git:

```sh
git --no-optional-locks -c core.fsmonitor=false -C <path> status --porcelain   # uncommitted and untracked files
git --no-optional-locks -C <path> stash list                                   # stashes
git --no-optional-locks -C <path> worktree list --porcelain                    # every working copy of this clone, and its branch
git --no-optional-locks -C <path> for-each-ref --format='%(refname:short) %(upstream:short) %(upstream:track)' refs/heads
git --no-optional-locks -C <path> log --oneline --branches --not --remotes=origin   # commits on no origin branch
git --no-optional-locks -C <path> remote -v
```

`--no-optional-locks` stops git from rewriting `.git/index` under `index.lock` when stat data is stale, and `-c core.fsmonitor=false` stops `status` from starting a monitor daemon or socket in `.git`.

Three things to know:

- **Count only `origin`.** A clone set up for kunchenguid/firstmate's validation pipeline has a second remote named `no-mistakes`, a gate on this computer. A commit that reached only `refs/remotes/no-mistakes/*` has left nothing safe behind: it is unpushed.
- **Never fetch.** A fetch writes to the clone. To learn whether origin has a branch, use `git --no-optional-locks -C <path> ls-remote --heads origin <branch>`, which writes nothing; if the app is not signed in to that host it may fail, and then you say the remote was not checked.
- **A worktree is part of its clone.** kunchenguid/firstmate leases task worktrees from a pool, usually under `~/.treehouse`, and each is registered in `projects/<name>/.git/worktrees`. Their branches live in the clone.

A clone is **clean** when it has no uncommitted or untracked files beyond ignored ones, no stashes, no worktree besides its own, and no commit missing from origin.
Anything else is **work that exists only here**: say exactly what, by branch and count, never "some changes".

## Fresh clone or link

Each project lands one of two ways, and your report to the first mate says which for each.

- **A fresh clone into the captain's projects folder.** For a project with an origin whose clone is clean. The new copy owes nothing to the kunchenguid/firstmate folder: kunchenguid/firstmate's branch pruning, its worktrees and its gate remote never touch it, and the captain can delete the kunchenguid/firstmate folder later without losing the project.
- **The existing folder, linked where it is.** For a project with no origin, where that folder is the only copy, and for a project whose clone holds work that exists only here. Nothing moves. Say on the project's line that it lives inside the kunchenguid/firstmate folder, and that deleting that folder would delete it.

If the captain chose a different rule in their words, follow it, and say per project what that risks.
Never propose a fresh clone for a project whose only copy of some work is the old clone, unless that work also stays reachable in the linked folder or the captain has said to leave it behind.

## Work in flight

A row under `## In flight` with a live record is being worked by one of kunchenguid/firstmate's agents now.
It does not come over as a task.
Two systems working one branch or one pull request would push over each other and merge twice.

For each one, show on the card: its id and title, its project, its branch, whether a pull request is open (from its newest status lines), and how long ago its agent last reported.
Then ask, per project that has any, with these options:

1. **kunchenguid/firstmate finishes it.** Recommended. The project comes over now; this work lands or is torn down in kunchenguid/firstmate, as it would have. Your report tells the first mate which branches and pull requests kunchenguid/firstmate still owns, so no task here touches them.
2. **Infinitary takes it over.** Only for work whose branch is on origin with nothing missing. The captain first stops that task's agent in kunchenguid/firstmate, which is their own step and one of the card's required actions; then a new task here continues on that branch. Declare the part with the branch's name, the pull request's address and "Take over" in its title, and make it need that required action.
3. **Leave it out.** Nothing is filed. It stays kunchenguid/firstmate's.

Never offer a takeover of work that is not on origin: the only copy is in a worktree kunchenguid/firstmate may recycle.
Never propose stopping an agent yourself, and never tear a task down to free its branch.

A row under `## In flight` with no live record is not in flight.
Show it under queued work with the words "kunchenguid/firstmate listed this as in flight but holds no task for it", and recommend bringing it over.

## Open pull requests from kunchenguid/firstmate

A branch named `fm/<id>` (or with the project's own prefix) with an open pull request and no live record is finished work waiting for the captain's merge.
List each with its address under what stays: the captain merges or closes it where the project lives, as before.
Offer no task for it.

## After the move

The kunchenguid/firstmate folder is as it was, and kunchenguid/firstmate still works.
Your card's folded part "Before you retire kunchenguid/firstmate" says what the captain would lose by closing it or deleting its folder, from what you read:

- each project that lives only inside that folder;
- each branch, stash and worktree that exists only there;
- each report a filed task's goal points to;
- its backlog history and its record of the captain's preferences.

Declare one required action, for the captain alone: close kunchenguid/firstmate once its work in flight has landed.
Closing it and deleting its folder are never yours, and never the first mate's.
