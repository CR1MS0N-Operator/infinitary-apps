# A tradeoff row names its option's value

INF-9058's answer, which the captain approved with Approve and build, after asking why every option on a card's chart read Something else.
The card (INF-8942's) wrote each tradeoff row as a bare `<tr data-inf-option>`, which reads as the empty value.
Its question's write-in was valued `""`, so the card check matched all three rows to it, and the chart drew three tiles in Something else's words.
The served rule said "a <tr data-inf-option> per option holding its value" and never showed the attribute with a value, though `docs/card-authoring.md` does.

What every author, the first mate and crewmates alike, is now told:

- In the card contract's tradeoff sentence: each row is a `<tr data-inf-option="value">` naming its own input's value.

The card check (`tradeoffProblem`, `src/shared/tradeoffChart.ts`) now also refuses a row with an empty `data-inf-option`, a row naming the question's write-in, and a second row naming an option another row names, each refusal naming the row and how to fix it.
The rule's one home stays the card contract sentence; the refusals are the reach an author meets only after the mistake.

The fixed context grows by about 5 tokens for both seats.

## Served sentences removed or altered

`node scripts/served-sentences.ts`: one sentence, the same for the first mate and the crewmate.

1. prompt
   - Before: A question whose options differ under two or more whole-product qualities carries a <table data-inf-tradeoff> under its options, which the app draws as a chart: a first row of an empty cell and a cell per heading, then a <tr data-inf-option> per option holding its value, the option in a few words, and in each heading's cell data-inf-level high, medium or low (high is always better) with a few words.
   - After: A question whose options differ under two or more whole-product qualities carries a <table data-inf-tradeoff> under its options, which the app draws as a chart: a first row of an empty cell and a cell per heading, then a <tr data-inf-option="value"> per option naming its own input's value, the option in a few words, and in each heading's cell data-inf-level high, medium or low (high is always better) with a few words.
   - Mark: kept, its meaning made exact: "holding its value" becomes the attribute written with the value of the option's own input.
