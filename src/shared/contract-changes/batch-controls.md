Adds the `inf:repos:batch-control` request, which starts a batched project's next batch now, pauses or resumes new batches, or stops its open batch.
Adds the optional `paused` field to a project's batch record and to the batches view, the optional `head` to the view's open batch, and the optional `stopped` to a finished batch.
An older side never sends the request, reads a record without `paused` as not paused, and shows a stopped batch as closed.
