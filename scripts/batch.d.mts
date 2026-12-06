import type { BatchPullJob, ChangedFile } from "./batch-pull.mjs";
/** How main's check sorts a push, with why in one sentence its run's summary shows. */
export type MainPushSort =
  | { kind: "full"; reason: string }
  | { kind: "covered"; run: number; reason: string }
  | { kind: "partial"; run: number; lanes: string[]; journeys: string[]; reason: string }
  | { kind: "outside"; pull: number; reason: string };
/** How main's check treats a push that merged a batch pull request. */
export function sortBatchPull(input: {
  tree: string;
  /** The pull request's number, which the reason names. */
  pull?: number;
  /** The pull request's runs on its version, newest first, each with its latest jobs. */
  runs: readonly { id: number; jobs: readonly BatchPullJob[] }[];
  files: readonly ChangedFile[];
  /** How many files GitHub says the pull request changed. */
  total: number;
  /** Every file under .github/ in the pushed version, path to text. */
  checkFiles: ReadonlyMap<string, string>;
}): Extract<MainPushSort, { kind: "full" | "covered" | "partial" }>;
/** Every file under .github/ in the checkout at `root`, path to text. */
export function readCheckFiles(root: string): Promise<Map<string, string>>;
/** What the job of a main run that left its push to the next batch starts with, after its trigger. */
export const LEFT_TO_NEXT_BATCH: string;
/** Whether a main run's jobs show it left its push to the next batch. */
export function leftToNextBatch(jobs: readonly { name: string }[]): boolean;
/** Whether a pull request came from another copy of the project into `repository`. */
export function isOutsidePull(
  pull: { head?: { repo?: { full_name?: string } | null }; base?: { repo?: { full_name?: string } | null } },
  repository: string,
): boolean;
/** Octokit instances, as actions/github-script passes them. */
export function readMainPush(
  github: unknown,
  repo: { owner: string; repo: string },
  push: { sha: string; tree: string; checkFiles: ReadonlyMap<string, string> },
): Promise<MainPushSort>;
