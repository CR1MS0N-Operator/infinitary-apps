# Each task's own memory scope on Linux

On Linux, a task's shells and its Claude client run in that task's own systemd user transient scope, with two memory ceilings, so a task that grows without bound is held inside its own scope and the app keeps running.
A Mac and a Windows machine keep the behaviour they had, and so does a Linux machine with no user manager to ask: that work runs in the app's own scope, as it always did.

## The scope

`TaskScopes` (`src/core/placed/taskScopes.ts`) makes one scope per task, named `infinitary-task-<task id>.scope`, in the user manager's `app.slice` beside the app's own `app-infinitary-*.scope`.
The task's id is escaped as systemd escapes a byte outside its unit-name alphabet (`_` becomes `\x5f`), so two task ids never share one scope and one id always names the same unit.
The unit is made by `systemd-run --user --scope --collect --slice=app.slice -p MemoryHigh=<bytes> -p MemoryMax=<bytes> -- /bin/sh`, and that shell reads a pipe only the app holds.
The shell is the unit's payload, so the scope ends with its last program, and when the app quits, the writing end of the pipe closes, the shell reads its end of stream and exits, and the unit goes with it: the app leaves no scope behind it.
`--collect` unloads the unit once it ends, which the stale `app-infinitary-*.scope` a killed app left behind did not do.

## The two ceilings

The ceilings come from the installed memory `/proc/meminfo` reports: `MemoryHigh` is a quarter of it, where the kernel throttles the task, and `MemoryMax` is all of it but the room the app keeps back (`memoryMarginBytes`), where the kernel refuses the task's further memory.
A machine of a gibibyte or less keeps half instead, since that room alone would leave a task less than half of it.
A cgroup that grows page by page is held at `MemoryMax` by that refusal rather than killed, so what ends a runaway is the kernel's OOM killer when memory must be freed at once, or the sweep at the task's close, and either one takes the task's scope rather than the app's.
The hard ceiling never binds below what the load line admits, so a heavy run a task declares (`docs/heavy-runs.md`) fits in the scope its task runs in.
The ceilings are the same for every task, because the app's answer to one task's runaway is that the task ends, not that the machine's memory is divided among tasks.

## Joining a scope

A task's scope is started once, before its first program (`start`), and every program after that joins it by its own process number, written to the scope's `cgroup.procs`, which the person's own account owns.
`JobManager.run` starts the scope before it spawns a shell command and puts the shell's own process number in it (`src/core/jobs/jobManager.ts`), and a coding session's Claude client joins as it starts (`claudeClientSpawn`, `src/core/claude/claudeClientProcess.ts`).
A scope holds one task's memory and nothing else: the app's own work, the first mate's, and every other task's stay outside it.
A command that ends in the moment it takes to join has nothing left to count, so it is not a failure.

## At the close

A task's close ends its scope in the leftover sweep, after its registered stops and keeps and before its folders are read for the programs that hold them (`docs/leftover-programs.md`, "At the close").
The end is the kernel's own for a whole cgroup, `cgroup.kill`, so a program that forked again is ended with the rest instead of being signalled one by one.
A kernel before 5.14 has no such file, so the close there runs `systemctl --user stop` for the same unit, which ends it on every systemd version.
The typed report says `stopped` when the unit is gone, and `failed` when the cgroup did not take the end or the user manager did not stop it, which also writes the one timeline line that names it; a scope that stopped is the close's ordinary work and writes no line.
A scope outlives the app run that made it, so a close ends the unit named for its task even when this run never started one.

## When there is no scope

A machine with no user manager, no `systemd-run`, no `/proc/meminfo` or no `app.slice` in the app's own cgroup line has no scope to make: `start` answers no, one line in the log says why, and the task's work runs in the app's own scope exactly as it did before.
A start waits at most two seconds for the unit and a close at most three for it to go, and a task's command is never refused or held because its scope did not come up.
