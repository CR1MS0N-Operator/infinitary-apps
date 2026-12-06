# Controls for a batched project's batches

The captain asked for manual control of a project's batches - start the waiting batch now, hold it past the gap, stop the open one - from the Batches panel and through the first mate alike.

The `app_change` catalog gains `project-batch-control`, in the asked tier, so the first mate acts on it only when the captain asks.
Its line names the four controls: `start-now` forms the next batch at once from the whole line, `pause` holds new batches past the gap until `resume` or `start-now`, `resume` lets the next one form once the gap passed, and `stop` closes the open batch's pull request at its head, puts its changes back in line with their approvals and pauses new batches.
Its current value lists each batched project with its waiting count, gap, next batch time, pause and open batch, so the first mate names the head a stop needs.
A held batch keeps `project-batch-answer`, which the new line names, and the `project-settings` line's `batchGap` words point to `start-now` for one early batch instead of a gap change.
The one home of each rule is that catalog line; the fixed context grows by about 130 tokens.
