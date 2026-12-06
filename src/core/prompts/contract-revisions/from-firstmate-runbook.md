# Moving from kunchenguid/firstmate runbook

INF-9424's approved plan, part 2 (built as INF-9449), with the captain's approval note labeling the tool `kunchenguid/firstmate` to disambiguate it from Infinitary's first mate agent.
The new built-in runbook Moving from kunchenguid/firstmate (`resources/runbooks/from-firstmate/`) starts on by default right after Moving secrets in and serves a six-sentence first-mate guide (`guide.md`).
That guide's one home is the runbook's `guide.md`; the full migration procedure, layout reference, mapping rules, live-work rules and typed inventory schema stay in its `from-firstmate` skill, which a crewmate opens only during a move.
The core first-mate prompt and tool surface are unchanged (`tests/firstmate-fixed-context.test.ts`), and the appended runbook guide adds about 250 tokens to the first mate's served runbook instructions while enabled.
