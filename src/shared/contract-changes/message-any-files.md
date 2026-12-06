# A message takes any file up to 25 MB

`inf:converse`, `inf:cards:reply`, a card button's value on `inf:cards:act` and `inf:cards:note-done`, and `inf:task:steer` take an optional `attachedFiles` list (`messageFilesSchema`, `src/shared/pictureSets.ts`): non-text files, or text files over 5 MB or not strict UTF-8, up to 25 MB together per message (`MESSAGE_FILES_MAX_BYTES`), apart from pictures and the four text chips.
The core keeps a private copy per message under `<userData>/attachments/<message id>/`, records it on the ask row as `kind: "file"`, and hands it to a crewmate started or steered from the message through the verified hand-over on whichever computer it runs.
An older home does not accept `attachedFiles`, so a view sends them only once its home's welcome lists this change and keeps today's notice otherwise.
