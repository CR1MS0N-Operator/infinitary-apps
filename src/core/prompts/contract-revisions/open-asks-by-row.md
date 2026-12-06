# Open messages sent by row

INF-8684's fix 2, the captain's pick on the plan that measured why the first mate's conversation folded so often: send only the changed `open_asks` rows on each wake, as `crew` and `open_cards` already are.
The whole open-messages list went again on every input where any message changed, and each captain message changes it, so most of its rows were re-sent unchanged.

What the first mate is now told:

- `open_asks` is a rows section keyed by `ask_id`: the complete context lists every row, and a later input carries only the rows that changed and the ids removed.
- Its note moves to a section of its own, `open_asks_note`, sent with the complete context and again only when the count of older messages past the listed few moves. The note now says that a row leaves when its message ends or newer ones push it past the listed few, and states that count in words instead of a `more` field.

The one home of each rule is the `open_asks_note` section; the served prompt and tool descriptions are unchanged, so the fixed context does not grow.
