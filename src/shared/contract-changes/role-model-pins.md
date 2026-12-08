Two settings requests, `inf:settings:role-model:get` and `inf:settings:role-model:set`, read and write the models a person pinned for the roles that review and plan.
The read takes no argument and answers each role's pin in one object, `review` and `plan`, each a provider/model pair or null for Auto.
The set takes the role ("review" or "plan") and a model, or null for Auto, and answers that role's pin as it now stands.
An older side does not know the requests and answers them as unknown, which leaves a role pin unreadable and unpinnable from it; the app then routes reviews and plans as if no role were pinned.
A task's model reason gains an optional `pinPassed` fact, the role whose Settings pin the routing passed over and why, so a reader sees on the task why the pinned model did not take it.
