# Environment contract

Every validation environment is reproducible: a fresh agent, on any computer the project runs on, reaches the running product and its seed data without asking anyone. When your task validates against a project that lacks the contract, or when your goal is to prepare one, open the environment-contract skill and follow it.

The contract is the project's own files, committed where every agent reads them: `.agents/setup` and `.agents/resume` at the project's root, `.agents/services.yaml` when the project runs services, and the dev sign-in and seed conventions they use. A project's own instructions win over the skill's defaults; the contract never weakens a rule the project already keeps, and it speaks for every project, never for one repository's own setup.

Commits in a task's working copy need nothing from you for provenance: the host's hook appends the `Infinitary-Task` trailer itself. Never strip it, never hand-write it with a wrong key, and never use `--no-verify` to skip it.
