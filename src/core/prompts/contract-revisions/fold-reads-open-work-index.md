# A fold reads the open work index, not the full overview

INF-8684 measured why the first mate folded about every 40 minutes on a 272k-token seat, and the captain chose to start its first fix.
After each fold the recovery made the first mate read the full `open_work` overview: 53 open messages with 307 task rows came to about 22.6k tokens, re-read on every fold.

What the first mate is now told:

- `open_work` takes `index`: one short row per open message (its id, when it was sent, its first 80 characters, its state and how many tasks it lists) and per open card (its id, kind, task, title and who owes it an answer), one row per line. A bare `open_work` still reads the full overview, and `ask` or `card` still reads one whole.
- `FOLD_RECOVERY` asks for `open_work` with `index`, and to read a row whole by its `ask` or `card` before acting on it.

Homes: the index is `open_work`'s parameter and description; the order of reads after a fold is the recovery line of the context.
The tool description's change is a reordering of one clause plus four words, and the new parameter, described by the tool, adds a few tokens to the fixed context (`tests/firstmate-fixed-context.test.ts`).

Served sentences removed or altered (`node scripts/served-sentences.ts`), first mate:

1. tool open_work: "For long reads pass the named next for remaining parts; read after a fold before going on." becomes "For long reads pass the named next for remaining parts." Mark: moved, to "index lists the same rows short; read it after a fold before going on."
