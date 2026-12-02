# Sections on a change's story

INF-8259's approved plan, from the captain's ask that runbooks, and any person writing one, shape the merge card without app code: "i want to get to a state where any user can implement".
A change story now carries optional `sections`, up to eight: `{id, data}` for a section a runbook declares in its own files (a JSON Schema, a card template and a pull request template, filled by a small logic-less fill), or the crewmate's own `{title, place, order?, body, text}`.
The home checks a declared section's data against its schema and fills its templates once, when it saves the story; data that does not match is refused at prepare, naming the path and the schema file.
A runbook's crew section may ask every story for a section (`asks`); a task served that ask has a story without it refused at prepare, naming the section and its schema file, and a task never served it is not refused.
The rule's one home is `prepare_change`'s story parameter: one sentence, about 75 tokens on the crewmate's tool surface, replacing the earlier sentence that named one runbook's part; the first mate's fixed context does not grow.
The words that runbook's section draws now live in its own files and its crew section, which tells the crewmate the data to give.

Served sentences removed or altered, from `node scripts/served-sentences.ts` against the main line: none for either instruction set; one crewmate sentence added on `prepare_change`'s story parameter.
