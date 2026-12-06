# Settings from a repository's own files

Adds the optional `fileSettings` field to a repository (`inf:repos:list` and every request that answers a repository): what its `.infinitary/settings.json` sets, the commit it was applied at, the app's own saved values beneath it, and a change to that file waiting for the captain's Apply.
Adds the request `inf:repos:apply-file-settings`, which applies that waiting change at the commit the view showed and answers the repository.
Adds the optional `projectSettings` field to a task's change line: each setting a change to that file sets, or returns to the app's own value.
An older view reads the repository's effective scope, rigor and Require pull request checks and offers them as editable; the home refuses a change to a value the file sets, naming the file.
A newer view on an older home sees no `fileSettings` and never sends `inf:repos:apply-file-settings`.
