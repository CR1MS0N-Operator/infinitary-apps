# The Rex mirror

An optional bridge that copies each open task's crewmate session into a Rex terminal session, so a person can watch a crewmate work from the Rex app on their phone.
Infinitary stays authoritative: the mirror is watch-only, it never writes to an agent, and a line a person types in a pane goes through the app's own steer lane.

## What it is for

A crewmate's commands and output live in the app's live transcript and on the person's phone already (`docs/ios.md`).
The mirror adds the same record to a terminal session the Rex client can attach to over the person's own tailnet, so a person can watch a long run from another device and read the raw command text rather than a summary.

## The switch

Settings → General has a **Rex mirror** switch, off until the person turns it on.
It is also a Settings setting in the action catalog (`src/shared/actions.ts`, the `rex-mirror` line), so the first mate and panels read and change the same switch the window shows.
The two requests are `inf:settings:rex-mirror:get` and `inf:settings:rex-mirror:set` (`src/shared/channels/settings.ts`), and `RexMirrorStatus` (`src/shared/rexMirror.ts`) is the shape they answer.
The value is stored as `rexMirrorEnabled` in the settings store.

## The mirror

`RexMirror` (`src/core/rexMirror/rexMirror.ts`) runs on the app's one-minute tick and follows up to `MIRROR_TASKS_MAX` (24) open or active tasks.
One task gets one Rex session, labelled `infinitary-<task key>`, started with `rex new` and given the pane program.
A start finds a session by that label first, so a restart of the app adopts the pane it left instead of making a second one.
A task that closes, or falls outside the newest 24, has its session killed.

Two files sit under the app's data folder in `rex-mirror/<task id>/`:

- `pane.txt` is the pane's text, which only the core writes.
- `typed.txt` is the lines a person typed in the pane, which the core reads, forwards and empties.

File modes are `0o600`, and `openMirrorFiles` never truncates a file that already exists, so a line typed before a restart is still forwarded.

## What a pane shows

The mirror draws from the crewmate's own session file, the JSONL under the session folder, read with `readSessionDelta` (`src/core/storage/sessionReader.ts`) and redacted with `redactObserveText`.
It never draws from the normalized event seam: `tool_start` and `tool_end` carry only a tool name, a call id and whether it failed, so a pane built from them would show no command text and no output.
Each tool call is drawn as `TOOL <name>: <the command or arguments>` and each result as its whole output, never truncated; a failed result is marked as a failure.
Escape sequences are stripped before they reach the pane, so a command's output cannot rewrite the terminal, drive the status protocol or clear the screen.
A line that is not the conversation, such as a system prompt or a sidecar entry, is left out.
The whole session is drawn when a mirror starts or adopts a task whose session file moved, so review picks up where it was.

## Status at a glance

The mirror writes an OSC 7501 sequence into the pane when a task's state changes, which Rex reads as the block's program status (`com.superlogical.terminal.program_status`).
The states are `idle`, `working`, `blocked`, `done` and `error`.
A blocked mirror carries a `kind` the protocol already has (`question`, `permission` or `auth`) and the waiting card's title as its message, so the phone can say what the task waits for without opening the pane.
Nothing is written while a state stays the same.

## Intervening

A line typed in a pane reaches `typed.txt`, and the next pass forwards it into the app's own lane: a plain line is steered through `inf:task:steer` and shows as a forwarded note in the pane.
A line that is only `stop`, `interrupt` or the same with a leading `/`, in any case, interrupts the turn through `inf:task:interrupt` (`rexMirrorLineAction`).
A sentence that merely mentions stopping is steered, never read as a command.
The mirror never sends keystrokes to an agent, and Rex's block input methods are not used to reach Infinitary at all.

## Talking to Rex

`src/core/rexMirror/rexCli.ts` reaches Rex as the person installed it, through the `rex` command on the path a crewmate's shell uses (`hostEnv()`), and nothing else.
Rex is preview software whose command line moves, so the mirror reads what a build speaks at runtime: `rex version` gives the build and the API revision range it supports, and the mirror calls only the verbs the whole 1.0 line has (`new`, `ls`, `send`, `kill`).
Every call is bounded by `REX_CALL_TIMEOUT_MS`, and a call that fails or times out is a `why` the mirror turns into its own status instead of an error a person has to read.

## When Rex is missing or silent

The mirror asks Rex per pass and costs the app nothing else.
A computer without `rex`, a build that does not answer `rex version`, or a server that does not answer `rex ls --json` leaves the mirror `off`: the status says why, one feed line says why the first time, and the task's own work is untouched.
Every Rex call is bounded by `REX_CALL_TIMEOUT_MS` (10 seconds), and the next pass tries again, so the mirror comes back without a restart when the server starts answering.

## Reaching it from a phone

The mirror never starts or reconfigures a Rex server.
The person runs their own, reached over their own tailnet: `rex server run` with a listener and `--extra-listen tailnet-serve`, as the Rex documentation describes.
`rex server start --tailscale` is not used anywhere in the app: it enrolls an embedded tsnet node of its own instead of using the tailnet daemon the person already runs.

## Where it lives

| Piece | Path |
| --- | --- |
| The service | `src/core/rexMirror/rexMirror.ts` |
| One task's mirror, its files and the session render | `src/core/rexMirror/mirror.ts` |
| Drawing a record and the status sequence | `src/core/rexMirror/render.ts` |
| The rex command line, bounded | `src/core/rexMirror/rexCli.ts` |
| The pane program | `resources/rex-pane/pane.sh` |
| The shared shapes | `src/shared/rexMirror.ts` |
| The switch in Settings → General | `src/renderer/src/settings/RexMirrorRow.tsx` |

The pane program ships beside the app as `rex-pane` (`electron-builder.yml`, `extraResources`) and runs through the shell the app already uses for a crewmate's commands.
