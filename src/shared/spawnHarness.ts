import { SLOTS, type Slot } from "./modelSlots";
import type { BackendId } from "./providers";

/**
 * The harness one crewmate spawn runs on. A Pi account serves either Pi's
 * full crews scaffolding or the lean Freehand shape, chosen by the slot the
 * routed model is placed in; an account of another backend keeps that
 * backend's own harness, which this split does not reach.
 */
export type SpawnHarness = BackendId | "freehand";

/** The harness whose shape is a short prompt, one shell and an editable notes file. */
export const FREEHAND_HARNESS = "freehand" as const;

/**
 * The harness a spawn gets: premium and high slots get the lean Freehand
 * shape, medium and low keep Pi's full scaffolding (the captain's approved
 * split, from the measured bake-off: frontier models gained with the lean
 * harness, workhorses lost without their scaffolding). A model placed in
 * several slots is read at its strongest, as routing reads it.
 */
export function harnessForSpawn(
  slots: readonly Slot[] | undefined,
  backend: BackendId,
): SpawnHarness {
  if (backend !== "pi") return backend;
  const strongest = SLOTS.find((slot) => slots?.includes(slot));
  return strongest === "premium" || strongest === "high" ? FREEHAND_HARNESS : "pi";
}

/**
 * The harness a routed model's spawn gets, read from the router when it can
 * answer: a test's stand-in router may carry no slot reading, which reads as
 * no known slot.
 */
export function spawnHarnessFor(
  router: { slotsOf?: (ref: { provider: string; id: string }) => Slot[] } | undefined,
  model: { provider: string; id: string } | undefined,
  backend: BackendId,
): SpawnHarness {
  const slots = model && typeof router?.slotsOf === "function" ? router.slotsOf(model) : undefined;
  return harnessForSpawn(slots, backend);
}
