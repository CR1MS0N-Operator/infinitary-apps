# A task's record no longer names an outside issue

A home with this change never sends the optional `issue` on `inf:tasks:detail`, and a view with it draws no Issue row on the record's Info tab, even for a detail an older home sends with one.
A view from before reads a detail without `issue` as a task that answers none, as before.
The field stays in the schema until the next major, since removing it would break a side written against it.
