# The cut-off wake names the tasks that move by themselves

INF-8296's approved plan, with the captain's answer "First mate and crew", moves a task on a Claude account a spent allowance cut off, by itself, when its turn ends, to another Claude account on the same side with room (INF-8491).
The `provider-cut-off` wake was still telling the first mate that every crewmate on that account waits for its reset and that a follow-up on another model is the way to go on sooner, so it could file duplicate work for tasks already moving.
The wake gains an optional `moving`: the open tasks on the account that move by themselves.
`tasks` now names only the ones that wait, with the same words as before; the wake then says the moving tasks go on, with their conversations, on another account of the same provider on the same side, that each timeline names the move, and to spawn no follow-up for them.
When every task on the account moves, the wake says only that the provider used up the plan's allowance and names the moving tasks.
The rule's one home is the wake; no rule moves, and the fixed context does not change.
