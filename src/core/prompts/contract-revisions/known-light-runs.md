# Known light runs

INF-9122's approved assessment keeps known light work out of the load line without exempting checks that can choose a heavy path. The one served home remains `CREWMATE_LOAD_LINE` in `src/core/pi/piResources.ts`. This adds about 67 tokens by the app's characters-per-four estimate on a load-enabled crewmate; the first mate's fixed prompt is unchanged.

## Served sentence ledger

- Before: For a heavy run, such as a build or check that starts many processes at once, use `infinitary-load-axi run --processors <number> --memory-mib <number> -- <program> [arguments]`.
- After: Run directly only when you know before launch that the whole run needs little CPU and memory. Reserve capacity for work that is heavy or could be heavy, even in one process. This includes installs, cold or large checks, chained builds, and test suites. If a command can choose heavy work after launch, reserve for that path before starting it. Use `infinitary-load-axi run --processors <number> --memory-mib <number> -- <program> [arguments]`.
- Mark: kept. Heavy work still uses the same wrapper; the process-count example gives way to the whole run's possible processor and memory demand.

The remaining load guidance, admission behavior and test policy are unchanged.
