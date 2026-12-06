# Why this model says when the reviewer placement changed a review's model

A task's `modelChoice` may carry an optional `reviewer`: `"kept"` when a review stayed on its builder's provider because every other provider's model at its level was at or below the near-floor or on credits, or `"away"` when it went to another provider while a builder-provider model ranked ahead of the pick.
The candidate that outcome passed over carries an optional `passedOver: true`.
A task's `modelReason` may carry an optional `kept: true` for the same stay.
A side without the change ignores the fields and words the choice from `decidedBy` as before.
