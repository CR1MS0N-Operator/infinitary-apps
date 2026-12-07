# A second first mate seat, its lane and its projects

Piece 2 of INA2-83's plan, which the captain approved with careful review on every part, built on piece 1's typed bounds.
The captain's words: "branch off to a second first mate once the first first mate is managing anywhere between 10 and 25 agents or crewmates depending on the complexity then we can keep branching that way until we get to a max of four first mates and anywhere between 50 to 100 crewmates".

Piece 1 served the bounds and the judgment; this piece gives the branch somewhere to be.
A fleet now opens up to four first mates, and each one is the same agent as the lead over its own durable lane, its own rolling record and its own projects (`docs/first-mate-fleet.md`).
So the `fleet` section's `opens_first_mates` key goes: it said this build opens one, and now the key would only repeat `max_first_mates`. The note served with the section says the rest.
`first_mates` now carries one row per seat open, each with the projects it owns, and `you` names the seat reading the section, so a branch reads which projects are its own.

The new tool `branch_first_mate` is the one home for opening a seat: it takes the project keys the new first mate owns, it names no seat number, and the host refuses past the captain's ceiling in words that say the ceiling and change nothing.
The core's fleet rule names the tool once and drops the condition that this app opens one, keeping every other judgment piece 1 put there, and adds the one rule the branch needs: an owner whose projects have all closed retires by itself and the lead owns them again.

The new rule costs the fixed part about 60 tokens by the app's count (characters / 4).
The `fleet` section is saved context, so the seat rows and the projects each owns are served when they change, never once per turn.

The rule that must hold for every fleet is that every report and every message reaches a seat that is open: a project belongs to one open seat, and one the record names nothing for belongs to the lead.
`firstmateFleet.test.ts` checks it on the real `FirstmateFleet` over a real inbox: a report on a branch's project, and the app's own message about one of its tasks, land on the branch's lane and not the lead's, the captain's words about that project reach the branch while words about everything reach the lead, no message is handed on twice, and a retired seat's waiting row moves to the lead pending again.
`fleetSeats.test.ts` checks the record itself: a file naming a seat the fleet does not open owns nothing, the lead comes first, the ceiling refuses the next branch in words that change nothing, and a retired branch's projects return to the lead with its number free again.

The ledger entry that comes with it:

INA2-86. The Firstmate opens a second, third or fourth first mate over the projects it judges are due, each with its own lane and rolling record, and every report and message reaches the seat that owns its project.
