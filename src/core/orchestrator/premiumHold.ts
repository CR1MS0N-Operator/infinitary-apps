import { type PlacementWait, placementPremiumModelWait } from "@shared/placement";
import type { PiModelRef } from "../routing/routingEngine";
import type { TaskRecord } from "../storage/taskRecords";
import type { CrewCore } from "./crewCore";

/** A start stopped just before its session opened, for a premium ask its program lacks. */
export class PremiumUnasked extends Error {
  constructor(readonly wait: PlacementWait) {
    super(wait.words);
  }
}

/** Throws `PremiumUnasked` when the model about to open is a part's named model now at premium without its program's ask. */
export function stopUnaskedPremium(
  core: CrewCore,
  taskId: string,
  model: PiModelRef | undefined,
): void {
  const wait = core.sessions.premiumWaitAt(taskId, model);
  if (wait) throw new PremiumUnasked(wait);
}

/**
 * A part whose script named a model the captain has since placed at
 * premium waits for its program's premium ask, never starting without it
 * (INF-7694); filing refused it already when it sat there. `before` is the
 * record as it stood before this attempt cleared its wait, which says
 * whether this wait was already said. `stopped` is the wait a session open
 * already decided on the offering it was about to open, which the name
 * alone may not decide.
 */
export function heldForPremium(
  core: CrewCore,
  taskId: string,
  before: TaskRecord,
  ignoreAsk: boolean,
  stopped?: PlacementWait,
): boolean {
  const premium = core.sessions.premiumUnasked(taskId);
  const wait = stopped ?? (premium ? placementPremiumModelWait(premium) : undefined);
  if (!wait) return false;
  // A reservation Automatic committed before a quit, whose preparation
  // never began, holds no room for a start that cannot happen: it ends,
  // and the computer it chose stays. One whose preparation may have begun
  // is left for the start that reconciles it.
  const placement = before.placement;
  if (placement?.reservation === "pending" && !placement.preparationStarted)
    core.options.tasks.placement.releasePlacement(taskId, placement.snapshot.orderId, "ended");
  core.options.tasks.placement.waitForPlacement(taskId, ignoreAsk, wait.words, wait.said);
  if (before.shape?.placement_wait?.words === wait.words)
    core.options.tasks.placement.setPlacementWait(taskId, before.shape.placement_wait);
  else core.placement.sayAutomaticWait(before, wait);
  core.facts.broadcastCrewCounts();
  return true;
}
