# The fleet's typed bounds and the branch judgment

Piece 1 of INA2-83's plan, which the captain approved with careful review on every part.
The captain's words: "branch off to a second first mate once the first first mate is managing anywhere between 10 and 25 agents or crewmates depending on the complexity then we can keep branching that way until we get to a max of four first mates and anywhere between 50 to 100 crewmates".
The captain's answers that settle this piece: the first mate judges and opens the branch on its own where work has already started and proposes it on a card whose Start opens it where it has not, and at the crew cap it brings waiting work to the captain, offering to override and spawn more agents.

The host holds only the numbers and the facts, in `src/shared/fleet.ts`: the band of 10 to 25 live crew a branch is weighed in, the ceiling of four first mates and the cap of 100 crewmates.
A saved context section, `fleet`, serves them with the live crew each first mate manages, the projects it owns and the seat reading it (`src/core/orchestrator/fleetFacts.ts`), counted by the same started-work rule as the window's crew counts.
`opens_first_mates` says how many first mates this app opens: one, so the rule names a branch only where the fleet fact opens one and no sentence asks for a seat this build has not got.

The judgment between the bounds is `FIRSTMATE_PROMPT_CORE`'s, its one home in STANDING RULES: inside the band the first mate weighs how complex that work is and how cleanly its projects split; where that work has already started it opens the branch itself, where it has not it proposes the branch on one decision card whose Start opens it; a fleet never opens a fifth first mate; at the crew cap it brings the waiting work to the captain before queuing more, with holding until crew free up as the default and overriding the cap to spawn more agents as the other action.
The note served with the `fleet` section names what each key means, so the core never says that twice.

The new rule costs the fixed part about 160 tokens by the app's count (characters / 4), inside its boundary (`tests/firstmate-fixed-context.test.ts`).
The fleet section itself is saved context, not fixed context: it is served once per conversation and again only when a count or an owner changes.

Its one rule that must hold for every fleet is that every started crewmate counts once, so the first mates' live counts add to the fleet's live crew and each first mate owns whole projects.
`fleetFacts.test.ts` runs it as a bounded check: every fleet of up to two projects and four started records, one record at a time being crew work that runs, work that waits, work that is not a crewmate, work on a project no first mate lists or no record at all, on live and archived projects (7,775 spreads), on the real `fleetFact`.

The ledger entry that comes with it:

INA2-85. The Firstmate reads a fleet fact with the captain's typed bounds, the live crew of each first mate and the projects it owns, and the core tells it when to weigh a branch and when to ask before passing the crew cap.
