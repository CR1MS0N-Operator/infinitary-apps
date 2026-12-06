# The environment contract and commit provenance

Two pieces of one approved plan (SCR-334): every project's validation environment is reproducible by any fresh agent, and every commit traces back to the task that made it.

## The contract a project carries

The `environment` runbook (a built-in, `resources/runbooks/environment/`) serves crewmates the contract and its `environment-contract` skill, the procedure that writes or repairs it for a project.
The contract itself lives in the project, never in the app: `.agents/setup` (idempotent, bounded, no lingering processes, no prompts), `.agents/resume` (the fast return to ready), `.agents/services.yaml` when the product runs more than one process, a development-only sign-in mechanism, deterministic seed data, and the exact check commands with their durations in the project's own instructions.
The skill is the specification; the app runs none of it.
Guidance for one project stays in that project's own `.claude/skills` or `.agents/skills`; the runbook's crew section only points agents at the contract and at the provenance trailer's one rule.

## Commit-to-task provenance

Every commit on a task branch carries the trailer `Infinitary-Task: <key>`, so `git log` alone traces a commit to its task without the app's record.
The mechanism is `src/core/workspace/taskTrailer.ts`:

- When the workspace service makes a task's working copy (`createTaskWorktree`), it installs a `prepare-commit-msg` hook in the hooks folder that repository runs hooks from, resolved against the working copy itself as git resolves it while committing - `core.hooksPath` when it sets one, its common `hooks` folder otherwise - and marks the task's key on the branch (`branch.<name>.infinitaryTaskKey`, beside the existing `infinitaryTask` id mark).
  The common folder serves every working copy of the repository; a relative `core.hooksPath` is read against each, so the folder may belong to one alone.
  A folder the app may not write a hook into is never written and never stops the task from starting: one inside the working copy, as a generated husky folder is, since a hook file there would join the crewmate's own commits, and one that is no folder at all, `/dev/null` being how a repository switches hooks off.
  Wherever the hook lands nowhere in a working copy this Mac makes, the task's own timeline says so in the person's language: at its start, once per move onto it, and on the review copy a code review makes here.
  A copy another computer makes is provisioned over `inf:working-copy:prepare`, whose reply carries no such field, so a task started, moved or reviewed there says nothing about it on the task's timeline.
- The hook reads the mark for the branch being committed and appends the trailer through `git interpret-trailers --if-exists doNothing`, which never writes one twice; a branch with no mark - the captain's own branches, in the same hooks folder - gains nothing.
- A repository that already runs its own `prepare-commit-msg` keeps it: the installer copies its exact bytes to `prepare-commit-msg.infinitary-chained` once, and the chain runs it first; a chained hook that fails still decides the commit, as git's own hook does, so the trailer never turns a refused commit into an accepted one.
- The host's own git never runs hooks (`GIT_CONFIG_PARAMETERS` in `src/core/workspace/git.ts`), so app-made commits are unaffected: the personal workspace's turn commit adds the same trailer in text instead (`withTaskTrailer` in `commitWorkspace`, keyed from the live task).
- A working copy made before this shipped carries no hook until something installs one there: the common `hooks` folder covers every working copy of the repository, while a relative `core.hooksPath` covers only the copy it was installed for, since git reads it against each copy.

Tests: `src/core/workspace/taskTrailer.test.ts` (real git, chaining, idempotence, the provisioned worktree) and `src/core/personal/liveWorkspace.test.ts` (the host commit's trailer).
