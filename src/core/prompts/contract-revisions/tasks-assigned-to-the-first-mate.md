# A task can be assigned to the first mate

INF-8221's approved plan, part 1, with the captain's answer "Keep it listed for the first mate, and on Heartbeat's list", and the captain's ruling on INF-8452's first version: such tasks are "assigned to first mate", so starting one asks the first mate to work on it, a wait is a link, and the assignment is a primitive of tasks for whatever only the first mate can do, not only after-merge steps.
Until now a merged change's story could leave an after-merge step to the first mate, such as deleting an Automation rule no crewmate can reach, and the merge filed nothing for it: the settled wake named the step once, and a step the first mate did not do in that turn was forgotten.

What the first mate is now told:

- `create_task` takes `doer` `firstmate`, which assigns the task to the first mate: its start - `start_now`, the captain's Start, or its `blocked_by` closing for a when-ready task - hands it to the first mate and no crewmate starts on it; it closes with `settle_task` done, why finished, with evidence, or `update_task` drop with a reason.
- A start the first mate did not make itself, the captain's Start or the ready sweep, sends an `[fm-op]` wake naming the task, its goal and how to close it; the first mate's own `start_now` answers with the same words. A second start is refused, saying the task was handed to it already.
- A task filed with nothing open to wait for - an after-merge step with none, or one the first mate's `create_task` files when-ready with nothing in its way - is handed by its filing with no wake, since the settled wake or `create_task`'s answer, which says it is handed to the first mate, already names it.
- A merge files each first-mate after-merge step as such a task, blocked by each task the step's `blockedBy` names. The settled wake, and the first mate's own `settle_task` result, name each step by that task's key and say how to close it: `settle_task` done, why finished, with evidence of what it changed and what shows it and a closing sentence naming it, or `update_task` drop with a reason when other work covers it.
- A new saved context section, `firstmate_tasks`, lists each live task assigned to the first mate by task id: its key, title, goal, where it stands (waiting for its blockers, due at the next sweep, unstarted, or handed to it), what it waits for, for a step its origin's key and why, since when it stood and how it closes. It goes whole in each new conversation and after a fold, then as a row joins, changes or closes. The `backlog` count leaves those tasks out.
- Heartbeat's standing list has a sixth row kind, `firstmate-task`, with its goal, whether it was handed over, and for a step its origin, new when it joins and at 1, 3 and 7 days, then weekly; its note names it.
- The Heartbeat guide each beat serves names the `firstmate-task` row and says under Act that a handed one is the first mate's to do, then close with evidence or drop with a reason, never leave; one not handed waits for its start or its blockers like any unstarted task.
- `settle_task` done on such a task refuses every why but finished, and finished with no evidence.
- Once handed, such a task counts as started: work linked to wait on it gets no wake or Heartbeat row about work nobody has started, and a crewmate's `check_change` diagnosis naming it as the dependency is told it is with the first mate, which does it with its own tools, and to report the wait once and end its turn.
- A crewmate's `prepare_change` description, and its refusal of a first-mate step that names a task or a project, say such a step files a task assigned to the first mate, which may name `blockedBy`.

Homes: the assignment and how a start treats it is `create_task`'s `doer` parameter; the hand-off is the start's answer and the `firstmate-task-handed` wake; the closing rule is the settled wake (and the `settle_task` result that carries the same words) for a step and the hand-off for any task; the list is the `firstmate_tasks` section; what a beat does with the row is the Heartbeat guide; the start and close refusals answer the calls that break them.
The first mate's `create_task` grows by the `doer` parameter, about 75 tokens of its fixed context; the Heartbeat guide, served only with a beat, grows by about ninety tokens; the crewmate's `prepare_change` description grows by eight words.

Served sentences this revision alters (`node scripts/served-sentences.ts`):

1. Crewmate, tool `prepare_change` · story
   - Before: Optional afterMerge: work started once this merges, not repeated in prose; task: an unstarted task's key; doer firstmate for a change in the app itself (Automation, settings, directions): it files no task.
   - After: Optional afterMerge: work started once this merges, not repeated in prose; task: an unstarted task's key; doer firstmate for a change in the app itself (Automation, settings, directions): it files a task assigned to the first mate, which may name blockedBy.
   - Mark: kept. The sentence now says what a first-mate step files, since the merge files a task for it, and that it may wait on other tasks.
