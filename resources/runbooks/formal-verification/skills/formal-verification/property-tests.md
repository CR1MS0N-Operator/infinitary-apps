# Property tests

A property test generates many inputs and checks the rule for each one, in the project's own test runner, against the real code.
It is the fallback, for a rule no proof, spec check or bounded check applies to, such as one over a wide range of values; the report says why no earlier method applied.

- **The expected answer.** Work it out apart from the code under test: from the rule itself (the parts sum to the total), from a simpler but obviously right version (sorting by a plain comparison), or from a round trip (load after save gives the input). Never compute it with the function under test or a copy of its logic.
- **Inputs that reach the hard cases.** Generate the shapes real data takes, then widen them to the rule's edges: empty, zero, one, the largest values, repeats, equal keys, unusual characters, every state an object can be in. Too-narrow inputs are the usual way a property test passes while the rule is broken; the break check is how you find out.
- **Orders of events.** For a rule about order, generate sequences of actions, apply them to the real code, and check the rule after every step.
- **A wide run during the task.** Run many cases while you work, such as tens of thousands, to find failures; say how many on the card.
- **A fixed seed in the committed test.** The committed test uses a fixed seed and a case count that keeps it fast, so it is a deterministic check like any other.
- **Each failure it finds** becomes a typed example test beside it, with the shrunk input written out, so it stays caught whatever the seed.
- **The library.** Use the language's common property-test library if the project has one; otherwise add it as a test-only package and name it on the merge card, or write a seeded loop by hand where the project refuses new packages.
