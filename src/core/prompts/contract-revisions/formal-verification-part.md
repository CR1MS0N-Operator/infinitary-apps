# A formal verification part on a change's story

INF-8227's approved plan, from the captain's ask to make it more obvious that formal verification ran, labeled with explicit wording.
A change story now carries an optional `formalVerification` part: up to six rules, each with its method (property, bounded or proof), its cases and seed or its bound, the break check and what it leaves unchecked, or one `noRule` reason.
The app writes each rule's strength words from the declared method, draws the part first under Checked in a block labeled Formal verification, and shows a Formal verification state with the rule count on the merge card's foot.
The rule's one home is `prepare_change`'s story parameter (two sentences, about 70 tokens on the crewmate's tool surface); the first mate's fixed context does not grow.
The formal-verification runbook's words move with it: its crew section tells the crewmate to fill the part and open its report lines with "Formal verification:", its skill names the part under "The words for the card", and its guide tells the first mate to use the label and the report's own claim words.
A task served that crew section has a story without the part refused at prepare, naming both ways to fill it; the runbook manifest declares this with the section's `storyParts`.
