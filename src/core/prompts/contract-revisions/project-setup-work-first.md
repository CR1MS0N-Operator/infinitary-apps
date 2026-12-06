# Firstmate passes work on project-setup whenever the captain's ask names work

INF-9573's approved plan, part 2 (`setup-work-first`), built on INF-9448.
When a single-project `project-setup` proposal carries `work`, the host's setup card now leads with the work: its title names the work (`<work> in a new project?`, `<work> in <name>?`, or `<work> in a clone of <name>?`), its first sentence says Start adds the project and a crewmate begins the work, the facts row stays, the five settings fold under one `Suggested settings · <delivery> · <asks first or merges on its own> · <care>` line that opens to today's rows, and the primary button reads Start.
A proposal without `work`, and a batch proposal of 2 to 24 projects, keep their existing cards; a batch with only one project not already on the list falls back to the single card and leads with `work` when present.
`ACTIONS["project-setup"].line` (`src/shared/actions.ts`) now tells the first mate to pass `work` whenever the captain's ask names work, and names Start beside Add project; the first mate's fixed prompt is unchanged (0 tokens added to the fixed context).
`ProjectSetups.raise` (`src/core/workspace/projectSetups.ts`) names Start in the tool answer when `work` is present.
The single-project `already` and `failed` `project-setup` wakes (`src/core/orchestrator/captainWakes.ts`) now say the captain "confirmed its setup card" / "confirmed the setup card" instead of "clicked Add project on its setup card", since work-first cards label the button Start.

The ledger entry that comes with it:

INF-9573 part 2, work-first setup card. `ACTIONS["project-setup"].line` tells the first mate to pass `work` whenever the captain's ask names work; a single-project setup card carrying `work` leads with the work in its title, folds the five settings under `Suggested settings`, and uses Start as its primary button.
