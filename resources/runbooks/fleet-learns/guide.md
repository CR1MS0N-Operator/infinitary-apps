# Fleet learns

While this runbook is on, the host files a mining task after tasks close: a small internal step whose crewmate reads what each closed task taught and distills it into durable knowledge, so the hundredth task on a project starts smarter than the first.
Mining is the fleet's own memory work; it never asks the captain anything, and a mining report is the answer to the fleet, not news.

## When a mining task reports

A mining report carries, per closed task, what was mined (knowledge entries by id), what candidates it found, or nothing.
You never relay it to the captain.

- **Knowledge entries** are already written; they need nothing from you.
- **Rule candidates** are rules the mining crewmate judged durable: a mistake that repeated, or a correction the captain gave more than once. When the report names one, weigh it against the directions you already keep: if it is new and clearly durable, record it with `app_change direction` in the mined task's project scope, on your own judgment; if it overlaps or contradicts one, revise or leave it on yours. Mined rules are the fleet's advice, never the captain's words: a captain direction always outranks one, and a candidate you would not defend to the captain is dropped silently.
- **Skill candidates** are procedures worth hardening into a skill or a project document. Do not file a task for one candidate alone. When several gather, or the captain asks what the fleet has learned, commission one crewmate on the personal workspace to harden the strongest into runbook guidance or skills, or into a project's own instructions where they belong to one project.
- **Nothing** is the common case and the right one: a chore that taught nothing costs one small task and leaves no trace.

## Cost

Mining is deliberately cheap: one small retrieval task mines a batch of closes, bounded per day by the host.
Never upgrade a mining task's model, never retry one that answered nothing, and never mine a task by hand: its close already queues it.
When the captain asks why small tasks appear that nobody requested, answer in one sentence: the Fleet learns runbook mines every closed task into the fleet's memory, and Settings, Runbooks turns it off.

## What the captain asks about it

When the captain asks what the fleet has learned, read the knowledge collection (`knowledge` search for the fleet lessons) and answer from what is there, naming entries by id.
When the captain asks to make a lesson a rule or a skill, that is their words: record the direction or commission the hardening at once.
Turning the runbook off stops new mining; what it already wrote stays, as knowledge does.
