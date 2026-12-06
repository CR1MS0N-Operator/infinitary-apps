A repository's view and its policy patch (`inf:repos:configure`) gain an optional `decisionCards`: `ask`, `recommend` or `choose`, who answers a crewmate's decision card in that repository.
A task's detail gains an optional `decisionCards` with the setting its cards follow and whether it is the task's own or its project's; it is absent while the task asks.
An older home sends no `decisionCards`, and a reader reads its absence as `ask`, so nothing is chosen automatically.
A window shows the row only from a home that sends the value, so it never sends the patch to a home that would refuse it.
