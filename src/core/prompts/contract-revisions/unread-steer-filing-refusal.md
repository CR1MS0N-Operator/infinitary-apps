# Refuse unnamed filing beside an unread mid-turn steer

INF-9278 traced a wrong You asked line on INF-9268 to a first mate turn woken by a crewmate's report while a captain's reply was accepted as a mid-turn steer that the session had not yet marked read.
When `spawn_crewmate` omitted both `ask_id` and `origin`, the host saw no current read message and silently saved the turn's one read report as the new task's origin, leaving the steered reply unattached.
The captain chose "Start the fix" on INF-9278's card, and this change builds on that spec.

What changed for the first mate:

- A `spawn_crewmate` or `create_task` call that gives neither `ask_id` nor `origin`, while the running turn holds at least one captain message accepted as a mid-turn steer that has not yet been marked read beside any read report, card choice or automation run, is refused (`steerBesideSourceRefusal` in `withAskAttribution`).
- The refusal names each unread steered message id and each read source by a name `origin` accepts, and reminds the first mate to pass `ask_id` (or `""` if unrelated) or `origin`.
- Passing an explicit empty `ask_id` (`""`) still declares work unrelated to the captain's message and is not refused by this check.

Homes: `steerBesideSourceRefusal` in `withAskAttribution`, which is the one home of the rule it states.
No prompt text or tool description changed: fixed context grows by 0 tokens, and no served sentence was removed or altered.
