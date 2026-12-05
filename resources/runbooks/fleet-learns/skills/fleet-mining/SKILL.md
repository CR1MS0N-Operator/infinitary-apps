---
name: fleet-mining
description: Mine one or more closed tasks into durable fleet memory - knowledge entries, rule candidates and skill candidates - so every completed task makes the fleet smarter. Read only when your task's title begins "Mine what ".
---

# Mining a closed task

Your task is the fleet's memory work, filed by the host because the tasks it names closed.
You write to the captain's knowledge collection and report candidates; you never edit a project, never write a direction yourself, never file work, and never ask the captain anything.

## What a lesson is

Mine only what the record shows, in four kinds:

- **Surprises**: what the crewmate expected that turned out wrong - a test rule, a tool's sharp edge, a service's real behavior - that the next crewmate in the same place would hit again.
- **Corrections**: what the captain corrected in a card reply or a steer, in their own words' direction, that a crewmate would otherwise repeat.
- **Proof**: what validation established and how, where a later task can trust it instead of proving it again.
- **Mistakes**: what went wrong and cost a turn, a version or a repair, so it becomes a standing lesson rather than a repeated cost.

A lesson is durable when a crewmate who never met this task would act differently knowing it.
Status, progress, what the task delivered, who did what and when, and anything already written in the project's own instructions, docs or tests are never lessons: the record keeps the first, the project keeps the second.
Secrets, personal details and raw dumps are never mined.

## How to mine one task

1. Read the task with the `tasks` tool: its record, reports and card threads, in other words its timeline where the record is large.
   Read what the crewmate found and what the captain answered, never only the outcome line.
2. Before writing anything, search the collection for what you are about to write: `knowledge` search with the lesson's own words.
   A lesson already there, or one the task's own project documents already say, is not written again; a lesson that sharpens an existing finding revises nothing yourself - record it as a candidate instead, since a finding is its author's to revise.
3. For each durable lesson, publish one finding with `record_knowledge`, cited to the task's report (`{task}` source) so it outlives the record and reads back to it:
   - `about` a concept named `Fleet lesson: <the subject in a few words>` - one concept per subject, so later lessons about the same subject gather under it. Reuse the exact existing concept when one names the same subject; publish it once with a plain explanation of what sort of lessons collect there.
   - the finding's text is the lesson in one or two plain sentences, with the project it holds for in `applies_to` when it is one project's fact, general when it is the fleet's.
   - an observation, never an inference, for what the record shows; an inference only for what you concluded from several records, said as one.
4. Never write more than three findings for one task. If it taught more, keep the three a stranger would most need.

## Candidates

What does not belong in knowledge yet goes in your report's typed result, never in prose alone:

- `rules`: candidate standing rules, each one sentence an agent could follow, with the evidence (which task, what repeated). Only what repeated or would repeat across tasks, never a one-off.
- `skills`: candidate procedures worth hardening into a skill or a project's instructions, each with the steps in a few lines and where they belong (the personal workspace's runbooks, or the project's own files).
- `mined`: the knowledge entry ids you published, per task key.
- `nothing`: the task keys that taught nothing durable.

## Boundaries

- Read-only on every project: you never edit, commit or file anything. Your writes are knowledge entries and your report.
- Nothing leaves the machines: everything you read is the app's own record.
- A task that taught nothing is the common case: report it under `nothing` and end. Never invent a lesson so the task looks mined.
- Mine what the tasks you were given show. Another task's record is not your work; a discovery worth its own mining closes and queues itself.
