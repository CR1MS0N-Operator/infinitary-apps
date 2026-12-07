Two settings requests, `inf:settings:role-model:get` and `inf:settings:role-model:set`, read and write the model a person pinned for a role, the review's or the plan's.
A newer side passes the role ("review" or "plan") and, when setting, a model or null for Auto.
An older side does not know the requests and answers them as unknown, which leaves a pinned role model unreadable and unpinnable from it; the app then routes reviews and plans as if no role were pinned.
A task's model reason gains an optional `pinPassed` fact, the role whose Settings pin the routing passed over and why, so a reader sees on the task why the pinned model did not take it.
