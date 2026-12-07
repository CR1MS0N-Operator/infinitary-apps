Adds an optional `tokens` ceiling to `costLimitSchema` (and `{ tokens }` limits) alongside `usd` so unpriced custom, subscription and local models cannot bypass per-task cost limits.
Older sides that omit `tokens` keep their existing USD limit behavior and inherit the default 25M token ceiling on any active limit.
