# Fleet learns

The compounding memory of the moonshot plan's fleet-learns part (SCR-334, captain-approved): every closed task is mined once, so what it taught reaches durable knowledge instead of dying with its record, and the hundredth task on a project starts smarter than the first.

## One owner

`FleetLearns` (`src/core/orchestrator/fleetLearns.ts`, wired by `startHomeFleetLearns` in `src/core/services.ts`) is the only writer of the mining ledger, the `fleet_learns_mined` table its migration adds to `firstmate.db`: one row per closed task, when it queued, which mining task covers it, when that mining ended, and how many mining tasks have closed without mining it.

## The flow

1. **Queue.**
   The discovery pass - once at start and hourly on the shared ticker - reads the last ninety days of closes through the `closed_at` index and inserts one ledger row for each close that is older than thirty minutes, whose close reason says the work finished (`landed`, `merged`, `answered`, `finished`), and whose title is not a mining task's own.
   A discarded, cancelled or superseded close taught the fleet nothing its record can defend, so it never queues; while no runbook that is on asks for the fleet-learns wake, nothing queues either, and turning the runbook on later reaches only the closes still inside the ninety-day horizon.
   The thirty-minute delay lets a quick repair or an undo settle before the fleet spends a model on the close.
2. **File.**
   The filing sweep, every five minutes on the ticker, files at most one batch per sweep and at most ten mining tasks a day.
   A batch is the oldest pending closes, filed together as one mining task in the project of the first close: several related closes cost one agent instead of one each.
   The task is an internal step (`shape.internal_step`) with its kind declared `retrieval`, so it routes at the cheapest tier and its report is the fleet's answer, never the captain's news; its title begins `Mine what `, and its id derives from the batch, so a restart or a retried sweep files nothing twice.
   It starts through the ordinary when-ready sweep, behind every other start the fleet owes.
   A mining task that closes without mining - `failed`, `discarded` or `cancelled` - returns the closes it carried to pending, one attempt further, so the sweep files them again as a new mining task; past three filings a close stays in the ledger, unmined and visible, rather than being filed for as long as the failure lasts.
3. **Mine.**
   The mining crewmate's procedure is the `fleet-mining` skill of the Fleet learns runbook: read each task's record, mine only what it shows - what surprised the crewmate, what the captain corrected, what proof was gathered, what mistake would repeat - publish durable lessons as knowledge findings about `Fleet lesson:` concepts citing the task's report, and report rule and skill candidates in the typed result.
   A task that taught nothing is recorded as nothing; the mining crewmate never edits a project, never writes a direction and never asks the captain anything.
4. **Harden.**
   The first mate's section of the runbook owns every judgment past the entries: a rule candidate worth keeping becomes a direction on its judgment, stamped advice since the captain never said it; skill candidates gather until several merit one hardening crewmate on the personal workspace; nothing is ever relayed to the captain, whose only surface is Settings, Runbooks and the knowledge the fleet accumulated.

## What the host never decides

The host reads typed facts only: the close, its reason, the delay, the ledger and the caps.
Whether a close taught anything, what a lesson says, whether a rule is durable and whether a skill is worth hardening are agents' judgments, in the skill and the first-mate guide; no host parser reads a report's prose for them (`docs/agents-reach.md`).

## Cost

Mining is bounded by construction: one batch per sweep, ten filings a day, three filings per close, the cheapest retrieval tier, nothing relayed.
The runbook starts off (`startsOff`), so a fresh install mines nothing until the captain turns it on in Settings, Runbooks; turning it off stops new mining, and what the fleet already learned stays, as knowledge does.

## Tests

`src/core/orchestrator/fleetLearns.test.ts`: a close past the delay queues once, nothing queues while the wake is unasked, one batch files one mining task naming each close, a crash between filing and binding files nothing twice, a mining task never mines itself, a discarded close never queues, the daily cap holds a burst cheap, a mining task that closes finished stamps its closes mined, a mining task that closes failed files a new one for the same closes, a requeue keeps the day's slot, a lasting failure stops at the filing cap with the close visible, and the mining id is deterministic.
`src/core/runbooks/runbooks.test.ts` and `src/shared/runbookWords.test.ts` hold the runbook's manifest, reach and words as every built-in's.
