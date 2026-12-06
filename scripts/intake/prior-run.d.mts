export const QUALIFYING_CONCLUSIONS: Set<string>;
export interface QualifyingRun {
  id: number | string | null;
  name: string | null;
  conclusion: string;
  jobsCount: number;
}
export interface PriorRunResult {
  ok: boolean;
  qualified: boolean;
  qualifyingRuns: QualifyingRun[];
  missingJobCounts: (number | string)[];
  error?: string;
}
export function checkPriorRun(options: {
  runs: unknown;
  jobsMap?: Record<string, unknown> | null;
  actor?: string;
}): PriorRunResult;
