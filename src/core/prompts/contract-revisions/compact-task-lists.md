# A task list is compact, and side_effect finds waiting tasks

INF-9156's fix 1, from the captain's Start on its selected fixes.
An outside intake round treated three issues with work under way as new, because the first mate built the round's list of waiting tasks from a `text` search whose answer came back cut.
Its 15 rows came to about 36 KB: each list row carried its goal, policies, waits and every relation, and the search also matched every round's long goal.
The first mate's runtime keeps about 9.8 KB of a tool answer, from its start and end, so the waiting tasks in the middle were missed.

A `tasks` list row is now the task's key, status, title, waiting line and closing reason; a by-key read gives everything else, unchanged.
A list of 30 waiting tasks now fits in well under the runtime's 9.8 KB.
`side_effect` true lists only side-effect tasks, such as the ones waiting to act when work ends, and false leaves them out.
By-key reads, field reads and the `card` read are unchanged.
Suggest tags' first step, served only on that press's turn, could no longer be followed from a list, so it now proposes from the listed titles and reads a sample by key for goals and dates.
The description grows by about 15 tokens on every tool surface.

Each rule this revision adds names its one home:

- What a list row holds, and that a key read gives the rest, is the `tasks` description.
- What `side_effect` selects is the `side_effect` parameter.
- How Suggest tags reads tasks now that a list row has no goal or date is step 1 of its note (`tagSuggestionNote`).

Removed or altered served sentences (`node scripts/served-sentences.ts`), for the first mate and the crewmate alike:

1. tool tasks
   - Before: Beyond context: key/task_id, kind/status/title/project, parent/blockers/blocked tasks/children, ready/wait; no bodies.
   - After: Beyond context: a list row is key, status, title, waiting line and closing reason; a key read gives the rest.
   - Mark: dropped, on purpose: "task_id, kind", "project, parent/blockers/blocked tasks/children, ready" and "no bodies" leave the list row; each is in a by-key read.
2. tool tasks
   - Before: Filters: project/status/key/id/title/goal/parent.
   - After: Filters: project/status/key/id/title/goal/parent/side_effect.
   - Mark: kept, with side_effect added.
3. Suggest tags note, step 1 (served only on a Suggest tags press)
   - Before: 1. Read the project's open tasks with the tasks tool, most recently updated first; add tasks done in the last 30 days when fewer than 20 are open.
   - After: 1. List the project's open tasks with the tasks tool, and its done tasks too when fewer than 20 are open. A list row gives a task's title, not its goal or dates, so propose from the titles and read a sample of tasks by key for their goals, keeping done tasks a key read shows closed in the last 30 days.
   - Mark: altered, on purpose: a list row no longer carries a goal or an update date, so "most recently updated first" and the 30-day rule move to a sample of key reads.
