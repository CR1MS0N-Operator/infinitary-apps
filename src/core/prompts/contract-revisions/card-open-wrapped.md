# A card's Open Wrapped button

INF-9541's approved plan, part 1: Wrapped gains a December door in the desktop top bar and a button atop Usage, and the first mate gains a way to answer an ask for Wrapped with a button that opens it.

What changed, with each rule's one home:

- **emit_card's actions parameter (`firstmateOpenEffectParam`, `src/core/pi/cardTool.ts`)**: the first mate's open effect takes `target: "wrapped"` beside settings, subscriptions and projects. A crewmate's open effect is unchanged.
- **The card contract's open line (`ACTIONS_OPEN_FOLDER`, `src/core/prompts/cardContract.ts`)**: now adds that target wrapped opens the captain's Wrapped picture, so an ask to see Wrapped gets a decision whose default action, Open Wrapped, opens it. A decision, not a note: a card with actions gives 2 or 3 of them, so a one-button note would be refused.

A view or phone whose hello does not list `card-open-wrapped` gets the card without that button (`src/core/connection/taskAllow.ts`).

The marked list from `node scripts/served-sentences.ts`:

1. First mate, tool emit_card · `actions`: "…folder true with target projects makes a Choose folder button, adding the folder the captain picks as a project." Kept: the sentence is unchanged up to that clause, and gains "; target wrapped opens the captain's Wrapped picture, so an ask to see Wrapped gets a decision whose default action, Open Wrapped, opens it."

Fixed context growth: the added enum value and the contract line's added clause cost about 30 tokens.

The ledger entry that comes with it:

INF-9541 part 1. The first mate's open effect takes target wrapped, and the card contract says an ask to see Wrapped gets a decision whose default action, Open Wrapped, opens it.
