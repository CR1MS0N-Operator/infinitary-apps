# Models

A spec check uses a model: a small description of the actors, their steps and the rule, which a model checker explores in every order up to a bound.
It is for rules about orders of events: several actors, retries, messages arriving late, a restart in the middle.

- **Write it from the documents and the user's words**, not from the code, so it says what should happen.
- **The smallest bound that shows the rule**: two or three actors, one or two restarts. Name the bound on the card.
- **One check that the good outcome can happen at all**, so a model where nothing ever happens does not pass by doing nothing.
- **The break check**: remove the step that keeps the rule, see the checker report a failing order, and restore it.
- **Tie it to the code**: turn each failing order the checker finds, and the order that keeps the rule, into a test of the real code that replays those steps. A model with no such test proves nothing about the code.
- **Where it lives**: the model and the checker's output stay in your task's evidence folder unless the project's own instructions keep models in the project. Never add a model checker to a project's checks.
- **The tool**: install the model checker into your task's temporary folder, such as the TLA+ tools on a Java already present, or Alloy.
