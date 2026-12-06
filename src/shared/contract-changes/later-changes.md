# A hello and a welcome list newer change names in a second list

A hello and a welcome may carry `laterChanges`, a second list of change names beside `changes`, with no count of its own beyond the frame's size.
`changes` keeps only the 256 names major 16 held when the folder reached the limit every older build reads (`CHANGES_LISTED_FIRST`), and every name added since goes in `laterChanges`.
A side that has the field reads both lists as one, so a feature that waits for a name finds it in either.
A phone reads both lists in a welcome, and lists its own few names in `changes`.
A side from before this change drops `laterChanges` unread and sees only `changes`, which holds every name it could know, so it is never refused for a list longer than 256.
