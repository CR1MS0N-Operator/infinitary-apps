# A queued task's first start waits for the first mate's go

INF-9500's plan, part queued-start-go, from the captain's question "shouldn't queued starts still go through first mate?", approved as "Build part 1 with a careful review" with their answer "Start as is, with Activity saying no directions were applied".
The ready sweep started queued work straight into placement - when-ready filings, the first mate's own among them, a plan's parts, work a merge or an approval unblocked, and a set start time - so the captain's standing directions never reached it.

- New wake `ready-start`: the ready sweep would start a queued task for the first time.
  The task shows Starting and waits for the first mate, as the captain's Start does.
  The first mate applies every standing direction that bears on it with `update_task`, passing `direction` with each direction's id, then `start_now`.
  It may hold the task only when a direction says when such work starts: `start_policy` on-request with that reason, or a link to the task it waits on.
  A turn that does neither starts it as it is, as does a first mate that cannot answer or whose turn fails or breaks; Activity says so.
- `create_task`'s answer for when-ready work nothing waits on no longer says a crewmate starts on it now when its first start waits for the go: it says "it shows Starting until you give it the go on the ready-start wake that follows".
- No tool description, parameter or core sentence changes; the wake is the rule's one home.
- A ready start the first mate's own open card still asks about, or whose answer it has not read, asks nothing and stays queued until the card is answered and read or withdrawn (the captain's pick on INF-9572's review, "Keep it queued until your answer is read or the card withdrawn"); the existing `card-question` refusal words are unchanged.
- Cost: the wake's words when one is served, about 110 tokens; the fixed context does not grow.
