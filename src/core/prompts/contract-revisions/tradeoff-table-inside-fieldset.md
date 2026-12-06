# A tradeoff table sits inside its question's fieldset

INF-9666's answer, which the captain approved with Start the chart placement fix now, after noticing a card's chart drawn above the wrong question.
The served rule said only that a question carries its table "under its options", while `docs/card-authoring.md` said "inside the question's fieldset, under its options".
About a third of saved cards with a chart put the table after the question's fieldset, and when two questions offered one value, such as `as-built`, the chart for the later question drew in the earlier one.

What every author, the first mate and crewmates alike, is now told:

- In the card contract's tradeoff sentence: the table sits inside its `<fieldset>`, after its options.

The chart (`questionOf`, `src/shared/tradeoffChart.ts`) now also reads a table written after its question's fieldset as weighing that question, so cards already written that way draw in the right place.
The rule's one home stays the card contract sentence.

The fixed context grows by about 5 tokens for both seats.

## Served sentences removed or altered

`node scripts/served-sentences.ts`: one sentence, the same for the first mate and the crewmate.

1. prompt
   - Before: A question whose options differ under two or more whole-product qualities carries a <table data-inf-tradeoff> under its options, which the app draws as a chart: a first row of an empty cell and a cell per heading, then a <tr data-inf-option="value"> per option naming its own input's value, the option in a few words, and in each heading's cell data-inf-level high, medium or low (high is always better) with a few words.
   - After: A question whose options differ under two or more whole-product qualities carries a <table data-inf-tradeoff> inside its <fieldset>, after its options, which the app draws as a chart: a first row of an empty cell and a cell per heading, then a <tr data-inf-option="value"> per option naming its own input's value, the option in a few words, and in each heading's cell data-inf-level high, medium or low (high is always better) with a few words.
   - Mark: kept, its place made exact: "under its options" becomes inside the question's own fieldset, after its options.
