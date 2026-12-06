# A plan part's merged need says why

INF-8804's plan, which the captain approved with Approve and build, after asking whether parts truly needed to wait for merges: they did not.
Planners marked a part's need on another part merged whenever the part used that part's code, because the served rule said "merged only when it needs the merged code" and never said that an approved start puts the part on the approved version, which already holds that code.
On batched pull requests such parts then waited for a merge nothing outside their working copy needed.

What a planner is now told:

- In the answer task's card contract: approved, the default, covers a need on the other work's code, files or generated output, which its approved version holds, since on batched pull requests the part starts on that version and merges behind it; merged is only for something outside the part's working copy that must see the work merged or released, such as a release, a deploy or a workflow that runs only from the default branch, saying what in `why`.
- In emit_card's `parts` shape: each need takes `why`, required with merged.

The host judges no reason: emit_card and start_plan's `changes` refuse a merged need without a `why`, in words that say what approved gives, and a chain saved before the field files as it was.
The refusal is the reach the planner meets only after the mistake; the rule's one home is the card contract sentence, and the parts shape names the field.

The first mate's served text is unchanged.
The answer task's card contract grows by about 70 tokens, and emit_card's `parts` description by about 35, both served to crewmates.

## Served sentences removed or altered

1. card contract, answer tasks
   - Before: It declares in parts each task its approval files and what each needs at the earliest moment that suffices: approved when the part can build on the approved version, merged only when it needs the merged code.
   - After: It declares in parts each task its approval files and what each needs at the earliest moment that suffices: approved, the default, when the part needs the other work's code, files or generated output, which its approved version holds, since on batched pull requests the part starts on that version and merges behind it; merged only when something outside the part's working copy must see it merged or released, such as a release, a deploy or a workflow that runs only from the default branch, saying what in why.
   - Mark: kept, its meaning made exact: "can build on the approved version" becomes the code, files or output the approved version holds, and "needs the merged code" becomes something outside the working copy that must see the merge.
2. tool emit_card · parts
   - Before: needs: [{on: a part id, step id or task key, moment: approved (default) or merged}], [] when none
   - After: needs: [{on: a part id, step id or task key, moment: approved (default: it needs that work's code, files or output) or merged (only when something outside its working copy must see that work merged or released), why: what must see it, required with merged}], [] when none
   - Mark: kept, with the field added.
