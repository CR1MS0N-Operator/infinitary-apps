# Held batch repair set, stop wake and fix withdrawal

Part 2 (`held-repair-set`) of INF-9435's approved plan (absorbing INF-5323): a held batch keeps its held versions, members, changes sent back, declared fixes (bound commit, verified base, approved version, early run and refusal), awaited fix and declared pass in one `repairSet`, carries approved held members less those sent back plus approved fixes on every combine regardless of trigger, and stops without pushing when a fix or held member cannot be carried.

The Firstmate's prompt and tools are unchanged; the fixed context does not grow.

A crewmate hears more: the new `batch-repair-refused` wake goes once to the refused fix's or member's crewmate, and to the batch's repair where that is another task, when a combine or `startTrial` cannot carry it or when a held member's approval ends; it names the change's version, the held version, the combine's reason, that nothing was pushed, and the answers that end it. Its one home is that wake.

`check_change`'s `batch.fix` now accepts `false` to withdraw the repair's own fix declaration (`BATCH_DECLARATION_WORDS.fixWithdrawn` and updated `BATCH_DECLARATION_WORDS.one`).

The `batch-repair` skill documents withdrawing a fix declaration with `batch.fix` `false` and handling the stop wake when a fix or held member cannot be carried.
