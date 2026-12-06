# The first mate can set how long closed tasks' working files are kept

INF-8658, the plan for explicit retention of closed-task files; the captain chose "Approve and build" with the temporary folder included, the folder inside Infinitary's own data, and Purge deleting kept files with the tasks. This is its part 1 (keep-apart-here).

What the first mate is now told:

- A new settings act, `kept-files` (area general, tier asked), saves how long a closed task's working files stay after its close: `week` (the default), `30-days`, `90-days`, `year` or `forever`. Its line says a shorter length deletes at once the kept files whose time it ends, and its current value's `goes` says how many tasks' files each length would delete now.
- Remove, which deletes every kept file, is not an act: it stays the captain's in Settings → General (`actionCoverage.ts`, destructive).

Homes: the act's line is its own, read through `app_state`, so the fixed context grows only by the act's id in app_change's list.
No served sentence is removed or altered.
The host adds no verdict: whether to keep files longer and for how long stays the captain's word, carried by the first mate under the act's asked tier.
