# The start answer names the key; steer and interrupt take one

INF-8592's audit of a day of sessions found the first mate told the captain a wrong task key twice: spawn_crewmate answered only "Recorded task <id>", so the first mate counted up from the last key it had read, and the task was in another project with keys of its own.
The same day steer_crewmate and interrupt_crewmate refused a task key eight times, because they took only the id while the task tools already took either.
The captain chose to start the fix as proposed, with no added instruction against guessing.

spawn_crewmate's answer, recorded or queued, now names the new task's key and title after its id: "Recorded task <id>, key <key>, titled "<title>"".
A task with no key yet answers without it.
steer_crewmate's and interrupt_crewmate's task_id now reads "Task id or key", and both resolve a key through the same resolver the task tools use; a ref that names no record goes on as given, as before.

Each rule's one home is the tool answer or the parameter description; nothing is added to the core.
