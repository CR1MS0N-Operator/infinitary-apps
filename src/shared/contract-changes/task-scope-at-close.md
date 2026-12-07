A closed task's leftover report (`leftoversReportSchema`) gains the optional `scope`, which is `stopped` or `failed` (`docs/linux-task-scopes.md`).
It names the task's own memory-capped Linux scope at the close: `stopped` when the kernel's own end took the whole unit, `failed` when the unit did not take it and a program may still run in it.
A close on Linux ends that scope whether or not the side reading the report lists this change, and the field only says what the end came to.
A home without this change reads the report as it did before, without the field, and never says a task's scope ended.
