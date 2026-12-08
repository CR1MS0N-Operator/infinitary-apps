# A task's cards carry what they hold

Each card of a task's detail (`inf:tasks:detail`, `taskCardRowSchema`) may carry `files`, `pictures` and `sounds`: what the card's latest version holds for the task's Files tab, open or closed.
`files` are the card's files for the captain as `CardFile` references, a merge card's from its saved story included; `pictures` are its verified pictures at their served addresses, a demo poster with its recording; `sounds` are its sound clips with their captions and lengths.
A desktop window that has the change draws the Files tab from them and reads a file's bytes only on a click, through `inf:cards:file`; the iPhone and iPad app ignores them until it draws a Files tab of its own.
A home without this change sends none, and a newer view draws no Files tab.
An older view ignores the fields.
