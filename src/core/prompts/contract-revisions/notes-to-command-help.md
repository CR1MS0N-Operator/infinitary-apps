# Three per-task crewmate notes move into command help and the source index

INF-9559 piece E (captain approved): reduces per-task crewmate fixed context by moving three conditionally needed passages verbatim to the help or index a crewmate opens when it needs them, leaving one pointer sentence in each served per-task note.

## Homes

1. `CREWMATE_STOPS_LINE` (`src/core/pi/piResources.ts`) -> `infinitary-stops-axi keep --help` (`commands.keep.description` in `src/core/axi/stopCommands.ts`, also shown in `infinitary-stops-axi --help`): the seven-sentence keep-a-job paragraph moves verbatim alongside the existing keep help description (preserving that a keep's remove runs after the stops), leaving `For a job the captain's words ask to keep running after the task, register no stop for it and run \`infinitary-stops-axi keep --help\` before you set it up.`
2. `CREWMATE_SECRETS_LINE` (`src/core/secrets/commandWords.ts`) -> `infinitary-secrets-axi ask --help` (`COMMANDS.ask.description` in `src/core/axi/secretsCommands.ts`, also shown in `infinitary-secrets-axi --help`): the three `ask`, `place` and `--how` sentences move verbatim alongside the existing ask help description, leaving `When the work needs a secret the captain has not kept, or one that stopped working, run \`infinitary-secrets-axi ask --help\`.`
3. `sourceContext` (`src/core/selfSource/resolve.ts`) -> `comparingBuilds` at the top of `self-map.json` (`SOURCE_INDEX_COMPARING_BUILDS`, written as the first key by `scripts/generate-self-source.mjs`): the four build-comparison sentences move verbatim, leaving `Read the executing computer's source only at the root above, starting with its index, which holds the steps for comparing another computer's build.`

## Marked served sentences

Per-task notes are not yet counted by `tests/crewmate-fixed-context.test.ts` (INF-9559 piece F adds them), so `node scripts/served-sentences.ts` reports 0 removed or altered sentences in the counted prompts and tools. Every sentence removed or altered across the three per-task notes is accounted for below:

1. `CREWMATE_STOPS_LINE`
   - Before: A job the captain's words ask to keep running after the task, such as a scheduled backup, is theirs, not scaffolding: register no stop for it.
   - Mark: moved (`src/core/axi/stopCommands.ts`, `commands.keep.description`, verbatim).
2. `CREWMATE_STOPS_LINE`
   - Before: Set it up with the system's own scheduler as the account your shell runs as - a systemd user unit or timer on Linux, a launchd agent on a Mac, where cron cannot read protected folders such as Documents - never as a plain background program.
   - Mark: moved (`src/core/axi/stopCommands.ts`, `commands.keep.description`, verbatim).
3. `CREWMATE_STOPS_LINE`
   - Before: Before you set it up, record a keep with `infinitary-stops-axi keep --label "<the job>" --check '<command that checks it runs>' '<command that removes it>'`; it answers a kept folder outside your working copy and temporary folder, which no close removes, so keep the job's script and files there and point the job at them.
   - Mark: moved (`src/core/axi/stopCommands.ts`, `commands.keep.description`, verbatim).
4. `CREWMATE_STOPS_LINE`
   - Before: A merge or an answer leaves the job running; a discard, cancel or failure runs its remove once.
   - Mark: moved (`src/core/axi/stopCommands.ts`, `commands.keep.description`, verbatim).
5. `CREWMATE_STOPS_LINE`
   - Before: Keep a job only when the captain's words asked for it to keep running; otherwise ask on a card first.
   - Mark: moved (`src/core/axi/stopCommands.ts`, `commands.keep.description`, verbatim).
6. `CREWMATE_STOPS_LINE`
   - Before: Your outcome card names the job, the computer it runs on, when it runs, how to check it and how to remove it.
   - Mark: moved (`src/core/axi/stopCommands.ts`, `commands.keep.description`, verbatim).
7. `CREWMATE_STOPS_LINE`
   - Before: A step that needs an administrator, such as a system-wide unit or letting a job run while the captain is logged out, is one required action naming its one command, never a password asked for.
   - Mark: moved (`src/core/axi/stopCommands.ts`, `commands.keep.description`, verbatim).
8. `CREWMATE_SECRETS_LINE`
   - Before: When the work needs a secret the captain has not kept, run `ask` with a short name and your reason, or `--replace` with the reference of one that stopped working: Infinitary draws its own field for the captain, and you hear once which reference was kept, never the value.
   - Mark: moved (`src/core/axi/secretsCommands.ts`, `COMMANDS.ask.description`, verbatim).
9. `CREWMATE_SECRETS_LINE`
   - Before: A place is only a short label such as staging that tells two secrets of one name apart.
   - Mark: moved (`src/core/axi/secretsCommands.ts`, `COMMANDS.ask.description`, verbatim).
10. `CREWMATE_SECRETS_LINE`
    - Before: When the captain must make or find the secret themselves, give `--how`: the clearest layout of how to get it, which its help describes.
    - Mark: moved (`src/core/axi/secretsCommands.ts`, `COMMANDS.ask.description`, verbatim).
11. `sourceContext`
    - Before: Read the executing computer's source only at the root above, starting with its index.
    - After: Read the executing computer's source only at the root above, starting with its index, which holds the steps for comparing another computer's build.
    - Mark: kept (meaning unchanged; adds pointer to the moved steps).
12. `sourceContext`
    - Before: A mutable checkout is not a frozen installed build.
    - Mark: moved (`SOURCE_INDEX_COMPARING_BUILDS` in `src/core/selfSource/resolve.ts`, written as `comparingBuilds` at the top of `self-map.json` by `scripts/generate-self-source.mjs`, verbatim).
13. `sourceContext`
    - Before: Before investigating another computer's build, compare its source commit with the local one: only matching known, immutable commits describe the same source.
    - Mark: moved (`SOURCE_INDEX_COMPARING_BUILDS` in `src/core/selfSource/resolve.ts`, written as `comparingBuilds` at the top of `self-map.json` by `scripts/generate-self-source.mjs`, verbatim).
14. `sourceContext`
    - Before: If they differ or are unknown, keep the builds distinct and ask the first mate to coordinate the existing verified file handoff from the investigated computer.
    - Mark: moved (`SOURCE_INDEX_COMPARING_BUILDS` in `src/core/selfSource/resolve.ts`, written as `comparingBuilds` at the top of `self-map.json` by `scripts/generate-self-source.mjs`, verbatim).
15. `sourceContext`
    - Before: Never substitute this task's checkout, latest main, or another installed version.
    - Mark: moved (`SOURCE_INDEX_COMPARING_BUILDS` in `src/core/selfSource/resolve.ts`, written as `comparingBuilds` at the top of `self-map.json` by `scripts/generate-self-source.mjs`, verbatim).
