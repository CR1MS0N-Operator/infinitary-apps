export const DEFAULT_TAG_PATTERN: string;
export function compareVersionTags(a: string, b: string): number;
export type ReleaseHoldsResult =
  | {
      ok: true;
      commits: string[];
      pattern: string;
      tags: string[];
      earliest: string | null;
      holds: boolean;
    }
  | { ok: false; error: string };
export function findHoldingTags(options: {
  commits: readonly string[];
  pattern?: string;
  cwd?: string;
  fetch?: boolean;
}): ReleaseHoldsResult;
