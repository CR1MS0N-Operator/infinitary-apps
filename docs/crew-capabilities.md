# A crewmate's capabilities

Before a crewmate opens, the first mate declares what its task needs (`spawn_crewmate`, `create_task`, `update_task`: a `capabilities` field of `skills`, `tool_groups`, `integrations` and a one-line `why`).
The host resolves that declaration with its own typed givens at every open and serves the result: the skills a session may load, the app tools it binds, and the connections it reaches.
Zero by default is the point - a skill, tool group or connection nobody named costs no context and cannot distract from the work.

The declaration is `capabilitiesSchema` (`src/shared/capabilities.ts`), stored on the task's shape as `capabilities`, and its resolution is `capabilitiesFor` (`src/core/orchestrator/capabilities.ts`).

## Legacy tasks

A task whose record holds no declaration resolves to `undefined`, and its session serves everything, as it was commissioned.
That covers every task recorded before this change, and nothing rewrites an older record: the served set is stamped on the record only once a task declared one.

## Tool groups

The app tools split into closed groups a declaration names by name (`TOOL_GROUPS` and `TOOL_GROUP_MEMBERS` in `src/shared/capabilities.ts`): `forge` (prepare, open and merge cards), `workflow` (checks, runs and artifacts), `panel` (a task's panel), `web` (web reads) and `record` (programs, required actions and knowledge).
The core communication tools - report, cards, replies, notes, follow-ups, tasks and knowledge reads - are always on (`CORE_TOOL_NAMES`), since a crewmate that cannot answer is no crewmate.
A tool in no group binds always, so a tool added later is never hidden by a group nobody knew to name (`filterToolsByCapabilities`).

Pi binds the undeclared remainder as a reserve it does not declare (`toolReserve`), so a correction adds one in the same conversation; Claude and Antigravity bind the declared set alone, since only a new conversation can widen theirs.

## Skills

A session's skills come from its working copy, the home's personal set and the person's plugins.
A declaration names skills by bare name, and each backend filters at open and at every reload: Pi through `skillFilter` on its resource loader, Claude through the project, personal and plugin stages, Antigravity through its instruction head (`filterSkills`, `src/core/session/projectResources.ts`).
Runbook skills are not filtered, because the host picks them from typed facts; AGENTS.md and CLAUDE.md always load.
A named skill the session cannot find simply loads nothing.

## Connections

A connection a declaration did not name is hidden outright: `forTask` and `forReader` scope the roster and every call through `declaredScope` (`src/core/integrations/declaredScope.ts`), so an unselected connection is neither listed nor reachable, in fact or in metadata.
The declaration is read at each call, so a correction reaches a running conversation without reopening it.
The roster also carries the app's own event sources, which belong to no connection and stay.
A task on a computer that runs work gets the same scope, since that path builds its reach the same way (`taskCommandHooks`).

## A correction

`update_task` replaces the whole declaration.
The host corrects the open conversation and stamps the set it serves on the record again: Pi re-lists its active tools and reloads its resources where the skills changed (`serveCapabilities`), keeping the conversation; Claude and Antigravity renew it, since their clients replay the tools they opened with.
A conversation that reopened on a changed set records the change on the record's timeline, with its stamp (`src/core/orchestrator/capabilityCorrections.ts`).

A scoped session's instructions add one line (`CAPABILITY_CORRECTION_NOTE`, `src/core/orchestrator/capabilities.ts`): a missing skill, tool group or connection is asked for with `needs_firstmate`, never worked around.
That line is the asking the strict floor rests on.

## Where it shows

`TaskCapabilitiesLog.recordServed` (`src/core/tasks/taskCapabilities.ts`) writes the set a conversation serves on the task's shape - the skills, the tool groups, the connections and the reason - when it opens and again when a live correction changes it, and each change joins that list.
The record's Info tab shows the newest set and the count of changes since (`capabilitiesViewOf`, `src/core/tasks/taskDetail.ts`).

## The first mate's catalog

The first mate reads what it may name as a compact catalog block: its projects, the connections the person signed in or added, and the personal skills when the global opt-in is on (`capabilityCatalog`, `src/core/orchestrator/capabilityCatalog.ts`).
Its standing rule (`src/core/pi/piResources.ts`) tells it to declare from that catalog, prefer the smaller set, never pad, and expect a crewmate to ask for more through `needs_firstmate`.

Contract revisions: `src/core/prompts/contract-revisions/declared-capabilities.md` (what the first mate is told) and `src/shared/contract-changes/declared-capabilities.md` (a placed open may carry `skills`; a computer listing the change filters, one without loads the whole set).
