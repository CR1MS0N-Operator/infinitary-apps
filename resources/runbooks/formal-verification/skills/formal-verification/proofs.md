# Proofs

A proof shows the rule holds for every input, machine-checked, of the code itself.
Use one only where a maintained prover reads the project's own language and its real code, such as Kani or Verus for Rust, CBMC or Frama-C for C, or CrossHair or Nagini for Python. It is the first method to try wherever such a prover applies.

- **Never prove a copy.** A proof of the same logic rewritten in another language, such as Dafny or Lean, says nothing about the code that ships. Where no prover reads the project's language, use the next method that applies.
- **State the rule as the prover's specification** from your plain sentence, and check that the specification is not trivially true: a precondition that excludes every input, or a postcondition the code satisfies by doing nothing, proves nothing.
- **Assume nothing unproved.** Every assumption the proof relies on is named on the card.
- **The break check**: break the rule in the code, see the proof fail, and restore it.
- **A proof that does not finish** within the task, such as one the prover cannot close or one that outgrows its time, falls back to the next method that applies; the report says the proof was tried and why it stopped.
- **The tool**: install the prover into your task's temporary folder, never into the project's checks unless its own instructions already run it.
- **The words**: proved for all inputs, naming the prover, only when the proof is complete for every input. A run with a bound, such as loops unrolled to ten steps, says checked up to that bound, unless the prover itself shows the bound covers every input.
