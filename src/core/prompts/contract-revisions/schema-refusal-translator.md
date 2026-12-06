# One translator words every schema refusal

INF-9094, part `p2-schema-translator` ("A refusal carries what passes"):
- Adds `zodRefusal` and `parseWithZodRefusal` (`src/shared/zodRefusal.ts`, re-exported beside `zodParameter` in `src/core/session/tools.ts`) and shared `validateToolArgs` (`src/core/session/toolArgs.ts`) so schema refusals on all three runtime boundaries (the Claude MCP tool server, Pi's `prepareArguments` after Pi's coercing check, and Antigravity's `AcpToolServer`), inner `.parse()` calls, `infinitary-axi`'s 1-based `argument N` refusals, and agent-facing zod validators print plain sentences naming parameter paths, what came, and what passes, reporting every fault and folding repeated sibling faults with no raw JSON.
- `emit_card`'s `parts` parameter description (`src/core/pi/cardTool.ts`) now names the `goal`'s 2,000-character limit (`PLAN_PART_GOAL_MAX` in `src/shared/planParts.ts`) beside the title limit. One home: the `emit_card` top-level `parts` parameter description.
- `resources/runbooks/formal-verification/crew.md` now states that `seed` is text and `unknown` needs at least one line, matching `resources/runbooks/formal-verification/sections/rules.schema.json`. One home: the formal-verification runbook's crew text.
- No rule is dropped or weakened; no repository-specific names are added.

## Served sentences removed or altered (`node scripts/served-sentences.ts`)

1. Crewmate · `tool emit_card · parts`
   - Before: `Only on an answer task's plan card: the tasks its approval files, each {id (kebab-case), title (at most 64 characters), goal, repo?`
   - After: `Only on an answer task's plan card: the tasks its approval files, each {id (kebab-case), title (at most 64 characters), goal (at most 2,000 characters), repo?`
   - Mark: kept (says all it did, adding the existing 2,000-character goal limit).
2. First mate: 0 removed or altered sentences.
