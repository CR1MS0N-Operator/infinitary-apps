# The first mate fleet

How many first mates an app runs, what each one owns, how a crewmate's report and the captain's words reach the one that owns them, and how a seat that has nothing left closes.

## The seats

A fleet has one to four first mates, numbered `1` to `4` (`src/shared/fleet.ts`).
Seat `1` is the lead: the app opens it at boot and it owns every project no branch does.
A branch is a second, third or fourth first mate, opened by the first mate itself with `branch_first_mate` when it judges the work has outgrown one seat (`src/core/pi/branchFirstmateTool.ts`, `docs/orchestrator-contract.md`, "The fleet's typed bounds and ownership").
Every seat is the same agent: one session contract, the same prompt and the same tool surface, differing only in the seat it is (`src/core/orchestrator/homeFirstmate.ts`, `firstmateOptions`).
A branch is built from the same deps at boot, one per seat the record names (`src/core/orchestrator/firstmateFleet.ts`).

The cap is the host's, never the model's: `branch_first_mate` names no seat, and `FleetSeats.open` refuses a fifth in words that change nothing.

## One lane for each seat

A seat reads its own durable inbox lane (`docs/inbox.md`).
The lead's lane is `firstmate`, the name every row saved before the fleet could branch already carries; a branch's lane is `firstmate:<seat>`, such as `firstmate:2`.
`firstmateLane` and `firstmateSeatOfLane` (`src/shared/fleet.ts`) are the only place that name is built or read, and `InboxStore` reserves each open seat's lane at boot, so recovery never consumes it as a crewmate's.
A row's `ref` still names the task or the card it is about, so the lanes hold the same shapes they always did.

## Who owns a project

Ownership is whole projects: a project belongs to one seat or to none, and one with no owner belongs to the lead (`fleetSeats`, `src/shared/fleet.ts`).
The record is one file, `userData/firstmates/fleet.json`, written by `FleetSeats` (`src/core/orchestrator/fleetSeats.ts`) alone, replaced atomically on each change:

```json
{ "version": 1, "seats": [{ "id": "1", "openedAt": 1765 }, { "id": "2", "openedAt": 1766 }], "owner": { "<project id>": "2" } }
```

`ownerOf` answers the lead for a project the record names nothing for, or names a seat that has since retired, so no message is ever left with no seat to reach.
`open` hands over only the projects no other seat owns: taking one a branch already owns would leave that branch's queued rows on a lane whose seat no longer owns their project, where the wrong first mate reads them.
A record that has drifted, such as one naming five seats or a seat that is not open, is repaired when it is read rather than refused: the lead stays first, seats past the ceiling are dropped, and an owner of an unopened seat goes back to the lead.

## How a message reaches its seat

A crewmate's report, a card's answer and the app's own notice about a task leave through the first mate's op door with that task's id, and `FirstmateFleet.route` hands each to the seat that owns the task's project, and to the lead for a task with no project.
The supervisor keeps one hooks object per seat and hands callers a dispatcher over the live ones (`CrewSupervisor.setFirstmateHooks`): a lane poke, the watchdog pass, a retry and a try-again run on every live seat, an app-wide effect such as the flagship move runs on the lead, and a seat's hooks are dropped when its agent is disposed.
Wakes and card answers go through the lead's hooks, which route them to the owning seat by project; a message already leaving from its owning seat stays local (`FirstmateAgent.notifyOp`, `notifyCaptainChoice`).
A close and a take-back ask `InboxStore.laneOf`, which `FirstmateFleet` wires to `laneForTask` once, at boot (`routeFirstmateLane`), so every existing caller keeps its shape and gets the right lane.

A captain's reply typed under a card takes the same hop through `FirstmateFleet.answerOnCardReply`: the project the reply's filter names, or the card's task's project when the filter names none, so the lead's own cards are never served by a branch.

The captain's words go to `FirstmateFleet.converseFor(projectFilter)`: the owner of the project the message filters on, and the lead for everything else - the words about all work, a project no branch owns, and a message with no filter at all.
The composer's busy state reads `FirstmateFleet.busy`, which is any seat in a turn, and the lead's own surfaces - the model, the session file, the app's notices - stay the lead's.

## A seat's own record

A seat's rolling record, its saved session pointers and its folders are its own, and the lead's keep the names and the settings rows a fleet saved before it could branch:

| | lead (`1`) | a branch (`2` to `4`) |
| --- | --- | --- |
| lane | `firstmate` | `firstmate:<seat>` |
| home folder | `userData/firstmate/home` | `userData/firstmates/<seat>/home` |
| sessions, Claude and Antigravity folders | `userData/firstmate/...` | `userData/firstmates/<seat>/...` |
| supervision log | `userData/firstmate/supervision` | `userData/firstmates/<seat>/supervision` |
| saved session rows | the key every build reads | the same key with `@<seat>` |

`seatDirs` (`src/core/orchestrator/fleetSeats.ts`) builds those paths, `Paths.firstmatesDir` names the folder a branch lives under, and `SettingsStore`'s `seatKey` adds the suffix (`firstmateSession`, `firstmateClaudeSession`, `firstmateAntigravitySession`, `firstmateSeatDigest`).
A seat's session carries its own Antigravity folder (`SessionSpec.seatHome`), so a branch's program record is the branch's, and forgetting one seat deletes nothing of another's.
Seat `1` therefore reads and writes exactly the rows and folders it did before, with no migration.

## Retiring a seat

A branch retires when every project it owns has closed - archived when its last repository left, or gone from the list (`FirstmateFleet.settle`, run at boot and once a minute on the ticker).
Its waiting rows move to the lead's lane first (`InboxStore.moveLane`), pending again and with their coalescing marks dropped, so nothing it held goes unread; then its agent is disposed, its ownership returns to the lead, and the feed says a first mate retired.
The lead never retires.
Nothing prunes a retiring seat's sessions: they stay on disk, as every session does (`docs/task-retention.md`).

## What the first mate reads

The `fleet` saved section serves the fact (`src/core/orchestrator/fleetFacts.ts`): the captain's typed bounds, the live crew of each seat, the projects it owns and the seat reading it.
Live crew is started crew work, the same `kind` and `status` rule the window's crew counts use, so the seats' counts add to the fleet's one number and each started crewmate is counted once.
The judgment between the bounds is served text, never a code path (`src/core/pi/piResources.ts`).

## What the captain sees

Each board project carries its owning seat (`ProjectView.firstmateSeat`, branch seats only; absent is the lead), read from the same record the lanes route by (`FleetSeats.ownerOf`, handed to the task protocol in `src/core/services.ts`).
While more than one seat is open, the stage seats each seat's crew in its own named cluster - the lead's on the first mate's ring under the lead's name, a branch's under its seat's (docs/crew-orbits.md, "Grouping by owning first mate") - the stored feed lines carry the branch seat (`FeedLine.firstmateSeat`, authored in `src/core/tasks/taskFeed.ts` and named in the Activity panel and its collapsed header), and a task record's header names the owning first mate beside its key.
A single-seat fleet changes nothing on screen.
