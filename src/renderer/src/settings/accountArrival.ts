import type { ShellEffect } from "@shared/cards";

/**
 * Where a card asking for a model account's sign-in lands in Settings ->
 * Intelligence: that account's row, or for a new account its provider's
 * Add account chip, in one computer's group - this computer's own
 * (`HOME_GROUP`) or a computer's that runs work, by its id. The group
 * scrolls it into view, marks it, puts focus on its action and starts the
 * sign-in there.
 */
export type AccountArrival = {
  group: string;
  accountId?: string;
  providerId?: string;
};

/** The first mate's own computer's group, in an arrival's `group`. */
export const HOME_GROUP = "home";

/**
 * The landing a card's open effect names, if any: an account to sign in
 * again (`restoreAccountId`, `accountId@computer` for a computer's own), a
 * computer's new account (`signInOn`), or a new account here (`addAccount`).
 */
export function arrivalOf(
  effect: Pick<ShellEffect, "restoreAccountId" | "signInOn" | "addAccount" | "target">,
): AccountArrival | null {
  const restore = effect.restoreAccountId;
  if (restore) {
    const at = restore.lastIndexOf("@");
    return at > 0
      ? { group: restore.slice(at + 1), accountId: restore.slice(0, at) }
      : { group: HOME_GROUP, accountId: restore };
  }
  if (effect.target !== "subscriptions") return null;
  if (effect.signInOn)
    return { group: effect.signInOn.deviceId, providerId: effect.signInOn.providerId };
  if (effect.addAccount) return { group: HOME_GROUP, providerId: effect.addAccount };
  return null;
}

/** Where the computer of a landed sign-in stands, each time the group draws it. */
export type ArrivalReach = "in-reach" | "connecting" | "away" | "older";

/**
 * A landed sign-in's request, kept by its group while Settings stays open:
 * `kept` until it starts, `started` once it did, `dropped` when the person
 * cancelled it. An older computer keeps it, so it starts once that computer
 * runs an Infinitary that can.
 */
export type ArrivalPhase = "kept" | "started" | "dropped";

/**
 * The next phase of a kept request as its computer's reach changes, or the
 * person cancels it, and whether to start the sign-in now. The rule this
 * holds, checked over every sequence of readings in `accountArrival.test.ts`:
 * a kept request starts at most once, and only while its computer is in reach.
 */
export function arrivalNext(
  phase: ArrivalPhase,
  event: ArrivalReach | "cancel",
): { phase: ArrivalPhase; start: boolean } {
  if (phase !== "kept") return { phase, start: false };
  if (event === "in-reach") return { phase: "started", start: true };
  if (event === "cancel") return { phase: "dropped", start: false };
  return { phase, start: false };
}
