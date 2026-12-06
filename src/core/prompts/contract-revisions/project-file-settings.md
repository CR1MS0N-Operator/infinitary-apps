# Settings from a repository's own files

INF-8221's approved plan, its project-file-settings part: a repository's `.infinitary/settings.json` may set that repository's scope, standing rigor and Require pull request checks, applied by the same rule as the files' automation rules (`docs/project-files.md`, "Settings").

- The `project-settings` catalog line adds one sentence, its home: a value the repository's `fileSettings.settings` names is refused there, so the first mate proposes a change to the file instead, and `fileSettings.pending` is a change to it that applies only after the captain's Apply in Settings. Its current value carries `fileSettings` when a file sets or waits to set something.
- A new catalog line, `project-file-apply`, of the captain's own tier: it says such a change applies only after the captain's Apply in Settings.
- The scope and rigor the first mate already reads for a repository are the effective ones, the file's value where it sets one; nothing new is said about them.

No served sentence is removed or altered (`node scripts/served-sentences.ts`: 0 for both seats).
Nothing in the core prompt or a tool description changes, so the fixed context does not grow; the catalog lines are read only when the first mate looks at project settings.
