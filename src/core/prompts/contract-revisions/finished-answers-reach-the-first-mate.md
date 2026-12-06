# A finished answer reaches the first mate, and its prompt names the outcome it owns

INF-8358, the captain's "Start the fix" on that investigation's card.
An answer task found that another task's pending reply broke the project's written rule, and reported finished with its own note up.
The whose-turn rule sorted that report as the captain's turn, so no wake carried the finding; the first mate saw it only as one context row during an unrelated turn, and the captain's Done on the note reached it as "dismissed".
Its rules also read as "leave it": context rows were records, not requests, and a closed answer meant stop.
The captain asked for general pieces, not a rule for this one case: let the first mate see every finished answer, state its goal once, and teach by example.

Each piece is an app change every Infinitary user gets.

What the first mate is now told:

- A report that finishes an answer still waiting on the captain wakes it (`answer-up`, docs/report-sort.md row 1f): a saved answer waiting for the captain's Done, or finished work whose own card is still up. A decision card or a declared wait on the captain keeps row 1, and once that wake has gone out for a task, the host records it in the inbox and every later report of the task stays row 1, so a crewmate whose answer gets replies is heard once (INF-731).
- That wake says where the answer waits instead of "the captain has read its outcome and nothing is left for it": "It declared its work finished; its note is still on the captain's screen; once they read it, you close the task." or "...; its saved answer waits for the captain's Done in its record, which closes the task."
- The context block's line for a note the captain closed names the captain's action: "marked the answer Done" for a saved answer's Done, "read the note (Got it)" for any other note. It used to read "dismissed", the word for putting a card aside, which resolves nothing.
- The core gains one goal sentence: "You answer for the outcome the captain is after, not only the message in front of you: when anything you learn shows the fleet's work falls short of it, act or ask."
- Two lines narrow to what they were written for. "Thread activity and state in context are records, not requests." becomes "A reply under a crewmate's card is that crewmate's to answer, not a request to you." In the answer-shape section, "Record their facts if needed, then stop; a closed answer is acknowledgement, not build permission." becomes "Record their facts if needed and build nothing on them; a closed answer is acknowledgement, not build permission."

A crewmate's finished receipt now says that finishing does not close the task while its card is up, and, when no decision card holds the task, that the first mate reads a finish once, not after every reply; that is the crewmate's text, not the first mate's.

Homes: the wake sentence is the report wake's only, the resolution words are the context block's only, and the goal sentence and the two narrowed lines stay in the homes they had (the core, and the card contract's answer-shape passage).
The fixed context grows by the goal sentence and the longer thread line, about 45 tokens.
The host reads only typed facts: the report's own finish, whether that wake already went out for the task (its inbox once-name), whether the saved answer still offers Done, which cards of the task are up, and the closed task's reason.

Served sentences removed or altered (`node scripts/served-sentences.ts`):

1. "Thread activity and state in context are records, not requests." - dropped, quoting the cut words "and state in context": a context row is no longer called a record the first mate leaves alone. What is left moved to "A reply under a crewmate's card is that crewmate's to answer, not a request to you."
2. "Record their facts if needed, then stop; a closed answer is acknowledgement, not build permission." - dropped, quoting the cut words "then stop": the line now forbids only building on those facts.
