# Keep a closed task's working files

Three requests serve Settings → General's Keep a closed task's working files (`src/shared/keptFiles.ts`; docs/task-retention.md, "Keeping working files longer").
`inf:retention:kept-files:get` reads the chosen length, what the Kept working files folder holds in bytes and tasks, and how many tasks' kept files each length would delete now.
`inf:retention:kept-files:set` saves a length and answers the same view; `inf:retention:kept-files:remove` deletes every kept file and answers it.
A home without the change has none of these requests, so a view asking it is refused: the view still draws the row, with its could-not-load error in place of the length and the kept size.
A custom panel cannot read the setting yet (`src/shared/panelSettings.ts`, ground `later`).
No order to a computer that runs work changes: while the length is longer than a week, a home with the change sends `inf:session:clean-files` later, at the end of the chosen time, and `inf:session:clean-temp` at the close as before.
