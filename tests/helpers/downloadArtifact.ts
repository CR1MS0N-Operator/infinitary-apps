import { join } from "node:path";
import { expect } from "vitest";

/**
 * The version of actions/download-artifact the workflows pin, 8.0.2, whose
 * layout `downloadArtifactFolder` follows; a step pinning another version
 * fails there, since that version's layout needs reading again.
 */
const PINNED = "actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333";

/**
 * The folder a download step unpacks one artifact into, as 8.0.2's
 * src/download-artifact.ts decides: a download by name, one with
 * merge-multiple, or one that found a lone artifact, by ID or pattern, unpacks
 * straight into `path`; each of two or more others unpacks into a folder of
 * its name under `path`. `found` is how many artifacts the download found.
 */
export function downloadArtifactFolder(
  step: { uses?: string; with?: Record<string, unknown> },
  path: string,
  artifact: string,
  found: number,
): string {
  expect(step.uses).toBe(PINNED);
  const straight =
    Boolean(step.with?.name) || String(step.with?.["merge-multiple"]) === "true" || found === 1;
  return straight ? path : join(path, artifact);
}
