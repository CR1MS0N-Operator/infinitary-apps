# Firstmate proposes 2 to 24 projects on one batch setup card

INF-9448's build, grounded on INF-9424's approved plan (part 1, `batch-setup`).
`app_change project-setup` previously proposed one project at a time, putting up one host card per project.
`projectSetupProposalSchema` (`src/shared/projectSetup.ts`) now also accepts `kind: "batch"` carrying 2 to 24 `projects` (each a single `clone`, `init` or `adopt` proposal plus an optional one-line `note` shown beside its row) and one shared `work`.
`ACTIONS["project-setup"].line` (`src/shared/actions.ts`) names this batch form; the first mate's fixed prompt is unchanged.
`ProjectSetups.propose` (`src/core/workspace/projectSetups.ts`) checks every item in the batch without writing, collects and throws every refusal in one error naming each refused row, omits already-managed projects and names them in the tool answer, falls back to today's single card when 1 project remains, raises no card when 0 remain, and otherwise raises one host card under `card-project-setup-batch-<hash>` (`docs/fleet.md`, "Asking the first mate to add a project"; `docs/card-authoring.md`).
Each row on the batch card arrives ticked and opens to today's five settings, keyed by a stable per-project token so revising the card in another order keeps every pick on its own project.
Add projects sets up each ticked row in order as the captain, skips unticked rows, continues past a row's failure (carrying a clone's typed sign-in refusal), and wakes the first mate once through `[fm-op] project-setup` (`src/core/orchestrator/captainWakes.ts`, `outcome: "batch"` with every row's outcome in order, or `outcome: "not-now"` naming all proposed projects when declined).
A single proposal keeps today's card and wake wording unchanged.

The ledger entry that comes with it:

INF-9448, batch project-setup card. `app_change project-setup` accepts `kind: "batch"` with 2 to 24 projects (each with an optional one-line `note`) and shared `work`, checking every row without writing, omitting already-managed projects, and raising one host card (`card-project-setup-batch-<hash>`) whose Add projects sets up each ticked row independently and reports every row's outcome once on the `project-setup` wake.
