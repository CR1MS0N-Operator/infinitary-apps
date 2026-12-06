# The captain types an address in the task browser, so a crewmate never asks for a link

INF-8676 designed an address bar for a task's browser, and the captain approved it.
A sign-in that emails a link sent the captain into a card's reply to pass the link on: three moves between the captain and the crewmate, and the link kept in the card's thread, the crewmate's conversation and the model service that reads it.
The task browser's row now has an address field that takes what the captain types or pastes while holding the page, and Enter opens it without recording it anywhere.

What a crewmate is now told:

- `emit_card`'s `browser_handoff`: while the captain holds the browser they can type or paste an address there, so never ask for a link in a reply.

Home: `browser_handoff`'s description, beside the rule that only the captain's Return control resumes the crewmate.
A crewmate's fixed context grows by about twenty tokens; the first mate's is unchanged, since it does not carry `browser_handoff`.
