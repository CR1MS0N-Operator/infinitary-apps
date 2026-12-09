import type { ControlProfile } from "./session";

/**
 * The three presets the app opens a session through: the first mate's rolling
 * seat (`seatSessionSpec`), a crewmate's coding session
 * (`crewmateSessionSpec`), and the one-shot a bounded question runs in
 * (`questionSessionSpec`). Every session the app opens is one of these, and
 * every role below names the one that serves it.
 */
export type SessionTemplate = "seat" | "crewmate" | "question";

/**
 * The control-profile facts a role can require of a harness: the ones whose
 * values are a closed one-of, so a requirement is an exact value and never a
 * threshold. `toolAnswerWhole` is left out because no role asks a client for
 * a limit; it is a number the first mate's tools read, not a role's need.
 */
export type ControlNeed =
  | "steer"
  | "interruptGranularity"
  | "quotaEvents"
  | "backgroundWork"
  | "failureSignals";

/** What a role requires of whatever harness serves it, fact by fact. */
export type ControlNeeds = Partial<Pick<ControlProfile, ControlNeed>>;

/**
 * A role is a thing the app asks a model to be: a seat, a crewmate, a review,
 * a classifier's one word, a decision model, a program's question, or material
 * the host renders into one of those (`opens: false`). Each role exists in
 * code so the question "which harness may serve this?" has one answer, read by
 * the presets and by `admissionRefusal` instead of being restated in prose.
 */
export type SessionRoleId =
  | "firstmate-seat"
  | "crewmate"
  | "review"
  | "kind-classifier"
  | "decision-model"
  | "program-ask"
  | "host-brief"
  | "runbook-guidance";

export type SessionRole = {
  /**
   * The preset(s) that serve the role: the one that opens its session, or the
   * ones that carry its material when `opens` is false.
   */
  readonly templates: readonly SessionTemplate[];
  /** True when the role opens a session of its own through `templates`. */
  readonly opens: boolean;
  /** What a harness must report for the role to be served; `{}` when nothing on the profile holds it. */
  readonly needs: ControlNeeds;
};

/**
 * Every role the app opens a session for, or renders material into one, and
 * the profile facts each requires. `needs` is what refusal reads: a harness
 * whose profile differs is refused at open, never used to half-serve the role.
 * Each entry says why in a comment, naming the code that makes the claim true,
 * so a reader checks the claim rather than trusting it.
 */
export const SESSION_ROLES: Readonly<Record<SessionRoleId, SessionRole>> = {
  // The captain's words, an inbox drain and a fold recovery reach the running
  // turn as a steer (`steer`/`steerFirst`), which a harness that queues a
  // followup for the next turn cannot do mid-turn.
  "firstmate-seat": { templates: ["seat"], opens: true, needs: { steer: "native" } },
  // A queued steer is tolerated (`steer`, `crewRuntime` tells the crewmate how
  // one arrived), and where a harness runs its own background work the
  // whose-turn rule answers "cannot tell" instead of proving a stop, so no
  // fact is required of a crewmate's harness.
  crewmate: { templates: ["crewmate"], opens: true, needs: {} },
  // A review is a crewmate session opened on the review brief
  // (`shape.kind === "review"` in `crewBrief`), so it reaches its session
  // exactly as a crewmate does.
  review: { templates: ["crewmate"], opens: true, needs: {} },
  // One word from one one-shot turn (`CLASSIFIER_MAX_OUTPUT_TOKENS`): no steer
  // arrives and no turn is interrupted, so any harness that opens the question
  // one-shot serves it.
  "kind-classifier": { templates: ["question"], opens: true, needs: {} },
  // The adapter asks a typed question through the same one-shot
  // (`questionTurns`); a harness that cannot open one is passed over when the
  // walk picks a model.
  "decision-model": { templates: ["question"], opens: true, needs: {} },
  // A program's `ask()` is the same one-shot with a JSON answer
  // (`programQuestions`), bounded and answered once.
  "program-ask": { templates: ["question"], opens: true, needs: {} },
  // The host renders the brief into the first prompt (`intentBrief`) and the
  // session's served instructions, so it rides the crewmate preset and asks
  // the profile for no fact of its own.
  "host-brief": { templates: ["crewmate"], opens: false, needs: {} },
  // A first-mate section arrives as appended instructions at an idle boundary
  // (`serveInstructions`) and a crew section as prompt text and staged skills
  // (`runbookSkills`); a harness that cannot serve changed instructions on
  // resume starts its conversation over (`takeRenewal`), a case the app
  // already handles.
  "runbook-guidance": { templates: ["seat", "crewmate"], opens: false, needs: {} },
};

/**
 * What one preset's spec must ask for: every need of every role it opens,
 * merged. The three presets read this rather than writing their own `needs`,
 * so a role added to the list changes what its harness must report and no
 * preset can drift from it; `roles.test.ts` holds the presets, the shipped
 * profiles and a real factory refusal to it.
 */
export function templateNeeds(template: SessionTemplate): ControlNeeds {
  const needs: ControlNeeds = {};
  for (const role of Object.values(SESSION_ROLES)) {
    if (!role.opens || !role.templates.includes(template)) continue;
    Object.assign(needs, role.needs);
  }
  return needs;
}

/** The roles whose needs this profile cannot meet, in no particular order. */
export function refusedRoles(profile: ControlProfile): SessionRoleId[] {
  return (Object.keys(SESSION_ROLES) as SessionRoleId[]).filter(
    (id) => admissionRefusal(profile, SESSION_ROLES[id].needs) !== undefined,
  );
}

/** Each fact a spec asks for that the profile reports differently. */
function unmetNeeds(
  profile: ControlProfile,
  needs: ControlNeeds | undefined,
): Array<[ControlNeed, string]> {
  const unmet: Array<[ControlNeed, string]> = [];
  for (const [fact, wanted] of Object.entries(needs ?? {}) as Array<[ControlNeed, string]>) {
    if (profile[fact] !== wanted) unmet.push([fact, wanted]);
  }
  return unmet;
}

/**
 * Who the refusal is about: the roles whose need it fails, so the sentence
 * says which work the harness cannot do, or the session itself when the failed
 * fact is one no role in the list asks for.
 */
function roleSubject(roles: SessionRoleId[]): string {
  // i18n-exempt: part of a factory's refusal, which is logged and never shown (docs/i18n.md).
  return roles.length === 0
    ? "this session needs"
    : roles.length === 1
      ? `the ${roles[0]} role needs`
      : `the ${roles.join(" and ")} roles need`;
}

/**
 * Why this harness may not serve this session, or undefined when it may. The
 * sentence names the role whose need it fails, so a refusal says which work
 * the harness cannot do rather than only which flag differs.
 */
export function admissionRefusal(
  profile: ControlProfile,
  needs: ControlNeeds | undefined,
): string | undefined {
  const unmet = unmetNeeds(profile, needs);
  if (!unmet.length) return undefined;
  const wanted = unmet.map(([fact, value]) => `${fact} ${value}`).join(", ");
  const reported = unmet.map(([fact]) => `${fact} ${String(profile[fact])}`).join(", ");
  const roles = (Object.keys(SESSION_ROLES) as SessionRoleId[]).filter((id) =>
    Object.entries(SESSION_ROLES[id].needs).some(([fact, value]) =>
      unmet.some(([unmetFact, unmetValue]) => unmetFact === fact && unmetValue === value),
    ),
  );
  // i18n-exempt: thrown to a factory's caller and logged, as every other session refusal is; no screen shows it (docs/i18n.md).
  return `cannot serve this session: ${roleSubject(roles)} ${wanted}, and this harness reports ${reported}`;
}
