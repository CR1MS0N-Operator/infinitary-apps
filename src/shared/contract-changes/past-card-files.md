# A past card carries its files

A past card (`PastCard`, on `inf:cards:show`, `inf:cards:past` and `inf:cards:show-past`) may carry `files`: the card's latest version's files for the captain, each a `CardFile` reference.
A window or phone that has the change draws the file rows on a past card and reads each file on click or press through `inf:cards:file`, as on an open card.
A home leaves `files` out for a reader that does not list this change, since an older desktop reads a past card strictly.
A view that has the change, joined to a home that does not, gets no `files` and draws no file rows on a past card.
