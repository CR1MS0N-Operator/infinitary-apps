# Stage greeting in the first mate's introduction context

INF-9573 (part `stage-greeting`) replaces the fresh-install `How we work` welcome card with an empty-stage greeting above the message box, following the captain's approved plan (`greeting: stage`, `starters: outcomes`, `lesson: note`).

What the first mate is now told:

- On a stage-greeted fresh install (where `greetingState` is `"stage"` and no `welcomeCardId` was ever created), the context block's `introduction` section carries `{ surface: "stage", title, body, already_created: true }` with the stage greeting's title, subtitle, and starter labels, so the first mate knows what the person already read on the stage and does not recreate an introduction card.
- Existing profiles that already have a saved welcome card keep the existing `introduction` payload unchanged.

Homes: the `introduction` context block entry in `src/core/orchestrator/firstmateContext.ts`.
The first mate's fixed prompt grows by zero tokens; the per-turn `introduction` context entry only appears for stage-greeted profiles (around 70 tokens) in place of the former welcome card introduction entry.
