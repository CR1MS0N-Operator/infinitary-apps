# A by-key task read is an overview

INF-8684 fix 3, from the captain's Start the picked fixes on the answer to why the first mate summarized its conversation so often.
Between summaries, task and card reads filled more of the first mate's context than anything else, and a by-key read ran 20,000 to 46,000 characters.
Its brief, reports and outcome were almost never quoted, and the card body was read again right afterwards in most whole-record reads.

A by-key `tasks` read now keeps every field of 1,000 characters or fewer and names each longer one with its length, under a note that each is one field read away.
It keeps the closing `resolution`, with the captain's answers, and a plan's `plan_parts` at any length while the read fits.
When the closing offer's body is the newest card, the overview keeps `card_words`, the offer's words, while the read fits and names `card` as the offer's markup; in a live evaluation a first mate given only the offer's actions acted without reading its body.
A field read is unchanged: one named field from an offset, whole when it fits one page.
The read also carries `card_words`, the newest card's words without its markup, beside `card`, its markup; a reader's words keep the marks its body has.
Lists, field reads and the `card` read are unchanged.
The description grows by about 20 tokens on every tool surface.

Each rule this revision adds names its one home:

- That a key read is an overview naming long fields, and what `card_words` and `card` hold, is the `tasks` description.
- That a named field is one field read away, and that nextOffset continues it, is the overview's note.
- That `card` and `card_words` hold a closing offer's body when the offer carries none is the line naming that field in the overview.

Removed or altered served sentences (`node scripts/served-sentences.ts`), for the first mate and the crewmate alike:

1. tool tasks
   - Before: Paging names remaining fields/lengths; identical card bodies appear once.
   - After: Identical card bodies appear once.
   - Mark: moved. Its paging half is now "A key read is an overview: long fields are named with their length, one field read away", and the rest is kept.
