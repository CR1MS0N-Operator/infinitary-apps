# Decision cards: a project or a task may let the app choose

INF-9049's approved plan, part 2, adds Decision cards to each project in Settings → Projects, under Ask before merging: Ask me (the default for every project), Recommend defaults, or Decide automatically.
The captain's words on that plan: "it should be a user choice per project or repo, so it doesn't apply to everyone", and their written-in answer asked that a task can override it; on the change's merge card they named the second option "recommend defaults" ("and make behavior reflect that as well") and the third "decide automatically".

What the first mate is now told:

- `app_change` project-settings' line names `decisionCards`, to set only on the captain's exact words, never as the first mate's suggestion; a consent or an effect always waits.
- `update_task` gains `decision_cards` (ask, recommend, choose or project), the task's own setting, under the same rule as delivery, autonomy and rigor.
- A card-choice wake the app made says so: the app chose the action automatically under the task's or project's setting, with every recommended answer, and the user did not pick it.
- An answer task the app's choice closed carries `automatic`, and its wake says the user did not pick it, while their setting authorizes it as their click would.

What a crewmate is now told, in its brief, only while its task's setting is not Ask me: the setting and where it comes from; under Decide automatically, that its decision cards are chosen at once by their default action and recommended answers; under Recommend defaults, that they wait for the user with their recommended answers picked; and that a card carrying a consent or an effect, or a required question with no recommendation, still waits.

The fixed context grows by about 90 tokens: the project-settings line is read through `app_state`, and the brief line reaches only a crewmate whose setting is not Ask me.
