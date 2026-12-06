# A plan card of one part offers careful review too

The careful review tick drew only on a plan card of two or more parts, and a plan card naming pieces without declaring parts asked its careful checkbox only for more than one piece, so a plan of one part or one build gave the captain no place to ask for a careful build of it.
The captain asked to fix the rule (INF-9056): "one part still needs to offer that option, cuz otherwise how would i ask for a careful build?"

What the crew and the first mate are now told:

- The card contract's plan-card rule (answer crewmates): the app draws a careful review tick on each part's row of a plan card that declares parts, one included; a plan card that builds work without declaring parts asks its one optional careful checkbox question for a lone piece too.
- `emit_card`'s `parts` description: the app draws the tick on each part's row, one part included, where it said with two or more parts.
- The refusal of a careful question written in the body says the app draws a tick on each part's row, a lone part's too, where it named a card of two or more parts.

The host holds the rest: `drawsCarefulTicks` is true for every card that declares parts, so `planPartsStrip` draws the tick on a lone part's row, `splitPlanDeclaration` keeps the chain's `rowTicks`, `carefulFromAnswers` reads that card's ticks, and `carefulAskRefusal` refuses a one-part card that asks careful review itself or builds its part on the ticks' answer.
A chain of one part kept before this change has no `rowTicks` and reads no careful answer, as before.

Homes: the plan-card rule is the card contract's, the field's shape is the `parts` description's, and the refusal answers the call that breaks it; no rule is added, so each stays in its home.
The words cost about 5 more tokens on an answer crewmate's card contract and none on the `parts` description; the first mate's served text is unchanged.

Served sentences altered (`node scripts/served-sentences.ts`, plus the answer-only card contract the budget reading does not serve):

1. tool emit_card · parts: "With two or more parts, the app draws a careful review tick on each part's row, ticked for a part with a review; the body asks no careful question." now reads "The app draws a careful review tick on each part's row, one part included, ticked for a part with a review; the body asks no careful question." Mark: kept, its meaning widened to a card of one part.
2. card contract, plan-card rule: "On a plan card that declares more than one part, the app draws a careful review tick on each part's row, …" now reads "On a plan card that declares parts, one included, …". Mark: kept, its meaning widened to a card of one part.
3. card contract, plan-card rule: "A plan card naming more than one piece without declaring parts asks one optional checkbox question listing each piece for careful review, …" now reads "A plan card that builds work without declaring parts asks one optional checkbox question listing each piece for careful review, a lone piece too, …". Mark: kept, its meaning widened to a plan of one piece.
