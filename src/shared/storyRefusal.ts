/**
 * The refusal a story with neither a picture nor a no-picture reason gets. It names the pictures
 * first, so a builder whose change people see takes them rather than writing a no-picture reason;
 * `scripts/evals/refusal-replay.ts` measures these exact words.
 */
// i18n-exempt: a tool error served only to the crewmate's model
export const NO_MEDIA_REFUSAL =
  "A story without media needs Before and After pictures of each view a person sees change, taken at base and head; only a change no person sees gives a no-picture reason.";
