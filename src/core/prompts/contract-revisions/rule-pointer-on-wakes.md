# A wake about a rule's task points to that rule, and a read answers its whole prompt

The captain chose the filing guard of a fix for outside intake replies that missed a project's reply method (INF-8353, "Start the fix now", built as INF-8380).
The first mate filed a waiting task from a runbook's generic words because the Automation rule's prompt, which named the method, had left its context in a compaction: the wake about that rule's task named only the task, and no read answered a rule's whole prompt, since the context cuts each prompt to 80 characters.
The captain asked for a pointer rather than the prompt itself, so the context never holds a second copy.

What the first mate is now told:

- A report wake about a task an Automation rule's run led to, and a Build row filing's wake from a reader such a run started, name that rule by its name and id, follow it with the line to follow the rule's prompt for the task, and say to read the prompt first with `app_state` read `automation.rule` when it is not in context whole.
- `app_state`'s reads gain `automation.rule`: one rule whole by its id, its name, state, schedule, project and full prompt. A rule deleted since answers that no rule has the id; a list that cannot be read answers why.

Homes: the pointer's sentence is the two wakes' (`rulePointerText`, src/core/orchestrator/rulePointer.ts); the read's words are its `about`, listed on demand by `area: "reads"`.
Nothing is said in the core or a tool description, so the fixed context does not grow; a wake about a rule's task grows by about sixty tokens.
