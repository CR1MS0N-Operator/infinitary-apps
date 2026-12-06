# A declined question stays answered

INF-9684's plan (part `declined-stays-answered`, #597): the captain chose "Yes: it returns only when its author names what changed", reversing INF-6523's detail that a card closed with Decline passes the repeat-question check.

- `emit_card`'s repeat-question refusal (`answeredQuestionRefusal` in `src/core/orchestrator/answeredQuestion.ts`) now treats a card closed by the captain with the app's Decline (`DECLINE_ACTION_ID`) as settling every choice question on that card; an author's own declining choice (`declines: true`) and any put-off (`until`) still do not.
- The refusal for a declined match says the captain declined every choice on that card, quotes any words they typed, and says `asks_again {card, why}` sends it once more on changed facts.
- The check covers the builder and every independent review in its chain symmetrically (`CardEmits.refuseAnsweredQuestion`).
- Fixed context grows by 0 tokens: the new words are served only in the tool refusal when an author repeats a declined question.
