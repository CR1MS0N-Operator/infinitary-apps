# One list of own styles and themes

INF-9312's approved plan, part 2, the captain's pick of one shared list: the person's own ambient styles and own color themes become one list the first mate's computer keeps and every window shows, while each computer keeps only what it plays and wears.

- **The `ambient-own-style` and `own-theme` lines** are now the first mate's own settings and save or remove only.
  Each line says the list is on every computer's window, that removing takes one off every computer and that a window playing or wearing it falls back, and that saving does not play or wear it: the first mate plays a saved style with `ambient-music` and wears a saved theme with `theme`, at the window the person asked from.
  Their `save` parameters no longer say "and play" or "and wear".
  These lines are the one home of that rule.
- **The `ambient.own-style` and `theme.own-theme` reads** answer the one list and no longer take `computer`; their descriptions drop the sentence saying they did, and `app_state` refuses a read that names a computer, in words saying reads answer the first mate's computer.
- The words add about 90 tokens where action lines are served and remove about 40 from the reads.

## Served sentences removed or altered

`node scripts/served-sentences.ts --base` this change's base found none in the prompt or tool schemas, since the action lines and reads are served from their own texts; these are the altered sentences, marked by hand.

1. `ambient-own-style` line: "Write the ambient music a person describes as their own style, or remove one, when asked: save plays it at once, and saving under a saved style's name changes that style."
   Altered: the first clause stays; "save plays it at once" is dropped, replaced by "Saving does not play it: to play it, use ambient-music with its id as style, at the window the person asked from."
2. `ambient-own-style` save parameter: "A style to save under its name, replacing one of that name, and play" - dropped "and play" for the same reason.
3. `own-theme` line: "Make the window's color theme a person describes as their own, or remove one, when asked: save wears it at once in this window, and saving under a saved theme's name changes that theme."
   Altered: "the window's" becomes "a", and "save wears it at once in this window" is dropped, replaced by "Saving does not wear it: to wear it, use the theme line with its id, at the window the person asked from."
4. `own-theme` save parameter: "A theme to save under its name, replacing one of that name, and wear" - dropped "and wear".
5. `ambient.own-style` read: "Pass computer (by name or id) to read a style saved on another computer's window." - dropped: the list is one, so there is no other computer's to read.
6. `theme.own-theme` read: "Pass computer (by name or id) to read a theme saved on another computer's window." - dropped for the same reason.
