import { type Said, said, saidLine } from "@shared/i18n/said";
import type { ForgeHealthChange } from "./signIns";

export type ForgeHealthNoteLine = { text: string; said?: Said };

/**
 * The feed line a sign-in's health change writes, or none (docs/forge.md,
 * "The one host card"; issue #613): a fresh or recovered sign-in records that
 * sign-in succeeded so Activity does not end on "sign-in started", and a host
 * going out of reach says so once when a project of the captain's lives there.
 * Startup health checks (`unknown -> ok`) and network recoveries
 * (`unavailable -> ok`) stay quiet, and a sign-in no project uses writes no
 * unreachable line (INF-2299 finding 5).
 */
export function forgeHealthNoteLine(
  change: ForgeHealthChange,
  projectsOnHost: number,
): ForgeHealthNoteLine | null {
  if (change.to === "ok" && (change.from === "none" || change.from === "needs_reauth")) {
    return saidLine(said("integrationsForgeSignedIn", { name: change.name }));
  }
  if (change.to !== "unavailable" || change.from === "unavailable") return null;
  if (projectsOnHost === 0) return null;
  return { text: `Could not reach ${change.name} - trying again.` };
}

export function forgeHealthNote(change: ForgeHealthChange, projectsOnHost: number): string | null {
  return forgeHealthNoteLine(change, projectsOnHost)?.text ?? null;
}
