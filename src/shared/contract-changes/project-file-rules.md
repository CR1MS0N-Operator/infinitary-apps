# Rules from a project's own files

Adds the optional `source` and `pending` fields to an automation rule (`inf:automation:list`, `inf:automation:save`, `inf:automation:state`): the repository and files that declare a rule from a project's `.infinitary` folder with the commit whose text it runs, and a change to those files that waits for the captain's Apply.
Adds the optional `files` field to the automation list: faults in each repository's project files at the commit last read.
Adds the optional `sourceCommit` field to an automation run (`inf:automation:history`).
Adds the request `inf:automation:apply`, which applies a file rule's waiting change at the commit the view showed and answers the rule, or null once the change removed it.
An older view reads a rule strictly, so a home answers a view that does not list this change its automation list without file rules and without `files`, and refuses that view `inf:automation:save`, `inf:automation:state`, `inf:automation:delete` and `inf:automation:notes-save` on a file rule, with words to update.
A newer view on an older home sees no file rules and never sends `inf:automation:apply`.
