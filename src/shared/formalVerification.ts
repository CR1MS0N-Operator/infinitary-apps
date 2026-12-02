import { z } from "zod";

/**
 * A change story's formal verification part (INF-8227's approved plan,
 * docs/forge.md "A formal verification part"): each rule the change checked
 * by machine, or why it had none. The crewmate declares the method and its
 * numbers; the app writes the strength words from them, so a sampled or
 * bounded check can never read as a proof.
 */
const words = z.string().trim().min(1).max(1000);

export const FORMAL_VERIFICATION_METHODS = ["property", "bounded", "proof"] as const;
export type FormalVerificationMethod = (typeof FORMAL_VERIFICATION_METHODS)[number];

export const formalVerificationRuleSchema = z.strictObject({
  /** The rule in one plain sentence, from the user's words and the project's documents. */
  rule: words,
  method: z.enum(FORMAL_VERIFICATION_METHODS),
  /** A property test's generated cases. */
  cases: z.number().int().min(1).optional(),
  /** A property test's fixed seed, as its runner takes it. */
  seed: z.string().trim().min(1).max(100).optional(),
  /** A bounded check's bound, in words: "3 actors and 2 restarts". */
  bound: z.string().trim().min(1).max(200).optional(),
  /** The deliberate break and the failure it caused. */
  breakCheck: words,
  /** What the check leaves unchecked. */
  unchecked: words,
});
export type FormalVerificationRule = z.infer<typeof formalVerificationRuleSchema>;

export const formalVerificationSchema = z
  .strictObject({
    rules: z.array(formalVerificationRuleSchema).min(1).max(6).optional(),
    /** Why the change makes or changes no rule that must hold in every case. */
    noRule: words.optional(),
  })
  .superRefine((part, ctx) => {
    const issue = (message: string) => ctx.addIssue({ code: "custom", message });
    if ((part.rules === undefined) === (part.noRule === undefined))
      // i18n-exempt: served to the crewmate as a tool answer
      issue("formalVerification gives rules or a noRule reason, exactly one of them.");
    for (const [index, rule] of (part.rules ?? []).entries()) {
      // i18n-exempt: served to the crewmate as a tool answer
      const name = `formalVerification rule ${index + 1}`;
      if (rule.method === "property" && (rule.cases === undefined || rule.seed === undefined))
        // i18n-exempt: served to the crewmate as a tool answer
        issue(`${name} is a property test: give its cases and seed.`);
      if (rule.method !== "property" && (rule.cases !== undefined || rule.seed !== undefined))
        // i18n-exempt: served to the crewmate as a tool answer
        issue(`${name}: cases and seed belong to a property test only.`);
      if ((rule.method === "bounded") !== (rule.bound !== undefined))
        // i18n-exempt: served to the crewmate as a tool answer
        issue(`${name}: a bound belongs to a bounded check, and a bounded check needs one.`);
    }
  });
export type FormalVerification = z.infer<typeof formalVerificationSchema>;

/** The block's label, the runbook's own name, on the card and the pull request. */
// i18n-exempt: a saved story keeps the host's English outline, read where the project lives (docs/i18n.md)
export const FORMAL_VERIFICATION_LABEL = "Formal verification";

/**
 * The strength words the app writes for a rule, from its declared method
 * alone (the formal-verification skill, "The words for the card"): only a
 * declared proof says proved, and a sampled or bounded check says it is not
 * a proof.
 */
export function formalVerificationStrength(rule: FormalVerificationRule): string {
  switch (rule.method) {
    case "property": {
      const cases = rule.cases ?? 0;
      // A saved story keeps the host's English outline (docs/i18n.md), so its numbers are grouped as English writes them.
      const grouped = String(cases).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
      // i18n-exempt: a saved story keeps the host's English outline, read where the project lives (docs/i18n.md)
      return `Tried ${grouped} generated ${cases === 1 ? "case" : "cases"} · seed ${rule.seed ?? ""} · not a proof`;
    }
    case "bounded":
      // i18n-exempt: a saved story keeps the host's English outline, read where the project lives (docs/i18n.md)
      return `Checked every case up to ${rule.bound ?? ""} · not a proof`;
    case "proof":
      // i18n-exempt: a saved story keeps the host's English outline, read where the project lives (docs/i18n.md)
      return "Proved for all inputs";
  }
}

/** The block's count beside its label: "1 rule checked by machine". */
export function formalVerificationSummary(count: number): string {
  // i18n-exempt: a saved story keeps the host's English outline, read where the project lives (docs/i18n.md)
  return `${count} ${count === 1 ? "rule" : "rules"} checked by machine`;
}

/** The one line a story with no rule carries under How it was checked. */
export function formalVerificationNoRuleLine(reason: string): string {
  // i18n-exempt: a saved story keeps the host's English outline, read where the project lives (docs/i18n.md)
  return `${FORMAL_VERIFICATION_LABEL}: no rule. ${reason}`;
}

/**
 * The prepare refusal of a story that says nothing of formal verification on
 * a task served guidance that asks for it (docs/runbooks.md, "Built-ins").
 * It names the guidance by what it asks, since a personal copy of the
 * runbook may carry another name.
 */
// i18n-exempt: served to the crewmate as a tool answer
export const FORMAL_VERIFICATION_ASKED =
  "Refused: the guidance this task was served asks every story to say what formal verification found, and this one says nothing. Give formalVerification with rules (each its rule sentence, method, cases and seed or bound, breakCheck and unchecked) or with noRule, one line on why the change makes or changes no rule that must hold in every case. The story was not saved.";
