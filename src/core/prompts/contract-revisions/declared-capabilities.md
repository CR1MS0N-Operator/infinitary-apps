# A task's capabilities are declared, and zero by default

INA2-12's approved plan, from the captain's words: a crewmate should load no skill, tool or integration it does not need, and the first mate should recommend the set per task.
The captain's purpose, in their words: "I am doing this to reduce token consumption on unneeded context but also to get more quality out of our agents".
The plan's two answers: an unselected integration is hidden outright, and a correction patches live where the backend can.

What the first mate is now told:

- `spawn_crewmate`, `create_task` and `update_task` take `capabilities`: skills by name, tool groups from a closed host-owned list, integration connections by name, and one line of why. `update_task` replaces the set whole.
- The context block carries a capabilities catalog: each group with the tool names it holds, the names that are always on, the connected integrations, and each project's skill names with one description line each, plus the person's own when their opt-in is on. It lists something only when that thing exists, so a setup with no plugins pays nothing for it.
- One standing rule says to declare from that catalog, prefer the smaller set, never pad a set with something the task might use, and expect a crewmate's `needs_firstmate` when it meets a need nobody foresaw.
- A correction reaches a task already at work: on Pi the crewmate keeps its conversation and its tool surface is re-listed in place; on Claude and Antigravity it continues in a new conversation that opens with the new set. This divergence is the plan's own and is told to the crewmate in the restart words it already reads.

Homes: the field and its rules are the three tools' `capabilities` parameter; the recommendation judgment is the core's one standing rule; the names are the context block's `capabilities` section.
The first mate's fixed context grows by about ninety tokens for the rule, and by the catalog, which is names and one line each.
