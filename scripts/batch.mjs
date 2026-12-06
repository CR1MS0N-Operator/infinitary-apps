/** Main's check sorting a push against the swept batch (docs/testing.md,
 * "The swept batch").
 *
 * A batch is one pull request from a branch of this repository whose name
 * starts with infinitary-batch/, one commit per change, merged in one push
 * (docs/forge.md, "Batches of your own"). batch-pull-request.yml runs the
 * swept batch on its version, and scripts/batch-pull.mjs reads that run.
 * This module reads it for main.yml's first job: a push whose files are
 * exactly a passed batch's needs no check run again, whether the batch
 * passed outright or on its confirm (the captain's pick on INF-3052,
 * "Nothing more: the batch's run and its recheck together passed every
 * test"), unless the batch changed a file its own run reads. Main's
 * own full check runs only for files no batch built.
 *
 * A batch that changed a file its own run reads still covers its push when
 * that run ran every job main's full check runs and passed each outright
 * (INF-8458's fix, the captain's pick "Both: rerun less often, and confirm
 * what still reruns"): main's full check reads verify.yml and every action
 * at the same version, so rerunning it would only roll the same tests again.
 * Otherwise such a batch partly covers its push: main's check reruns only the
 * lanes main's full check runs that the run did not pass on its first try,
 * and the alpha reruns only the journey lanes it did not pass on its first
 * try (scripts/check-lanes.mjs); every lane the run passed on its first try
 * passed on exactly these files with no confirm or retry standing in.
 * Each sort says why in one sentence, which main's run writes to its summary.
 *
 * A push that merged an outside contributor's pull request is left to the
 * next batch (INF-6982, the captain: "make outside PRs not trigger this at
 * all, and simply ride my next alpha cut from my batches"): main's check
 * stops itself with no alpha, and the next batch, combined on top of main,
 * checks the change and its alpha ships it. That holds only while the commit
 * before it is accounted for, so a batch whose own main run the queue
 * dropped still gets a full check and an alpha.
 */
import { readdir, readFile } from "node:fs/promises";
import { posix } from "node:path";
import {
  BATCH_PULL_RUN,
  batchPullTree,
  batchRunCheckFiles,
  changedCheckFiles,
  isBatchPull,
  isBatchPullRun,
  windowsOnlyCheckFiles,
} from "./batch-pull.mjs";
import { splitLevel } from "./ci-job-names.mjs";
import { JOURNEY_LANES, MAIN_LANES } from "./check-lanes.mjs";
import { batchFirstTry, ranMainCheck } from "./main-alpha-proof.mjs";

/**
 * Every file under .github/ in the checkout at `root`, path to text, as
 * sortBatchPull reads the check files of the pushed version.
 */
export async function readCheckFiles(root) {
  const files = new Map();
  for (const entry of await readdir(posix.join(root, ".github"), { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = posix.relative(root, posix.join(entry.parentPath ?? entry.path, entry.name));
    files.set(path, await readFile(posix.join(root, path), "utf8"));
  }
  return files;
}

/**
 * The pull request a commit merged, or undefined when it merged none. A
 * batch that carried an outside pull request merged both, and GitHub may
 * name the batch's merge on each: the batch pull request is the one merged.
 */
async function mergedPull(github, repo, sha) {
  const { data: pulls } = await github.rest.repos.listPullRequestsAssociatedWithCommit({
    ...repo,
    commit_sha: sha,
  });
  const merged = pulls.filter((candidate) => candidate.merge_commit_sha === sha);
  const repository = `${repo.owner}/${repo.repo}`;
  return merged.find((candidate) => isBatchPull(candidate, repository)) ?? merged[0];
}

/**
 * What the job main.yml's run shows when it left its push to the next batch
 * starts with, after its trigger: `Main push · Left to the next batch (pull
 * request N)`.
 */
export const LEFT_TO_NEXT_BATCH = "Left to the next batch (pull request ";

/** Whether a main run's jobs, by their names, show it left its push to the next batch. */
export const leftToNextBatch = (jobs) =>
  jobs.some((job) => (splitLevel(job.name)?.purpose ?? "").startsWith(LEFT_TO_NEXT_BATCH));

/**
 * Whether `pull` came from another copy of the project, or from one since
 * deleted, into `repository` itself: an outside contributor's pull request,
 * as contributors.yml and scripts/failed-checks.mjs tell it.
 */
export const isOutsidePull = (pull, repository) =>
  pull.head?.repo?.full_name !== repository && pull.base?.repo?.full_name === repository;

// A run ended success or failure checked its version; a cancelled run checked
// nothing unless it was itself left to the next batch. A run the queue
// dropped for a newer push, or one that cancelled itself while it waited for
// an alpha, ends cancelled too, and the version it held then rides this
// push's full check.
const CHECKED = new Set(["success", "failure"]);

/** Whether main's newest push run at the commit before `sha` checked it or left it to the next batch. */
async function parentAccounted(github, repo, sha) {
  const { data: commit } = await github.rest.repos.getCommit({ ...repo, ref: sha });
  const parent = commit.parents?.[0]?.sha;
  if (!parent) return false;
  const { data } = await github.rest.actions.listWorkflowRuns({
    ...repo,
    workflow_id: "main.yml",
    head_sha: parent,
    event: "push",
    exclude_pull_requests: true,
    per_page: 20,
  });
  // GitHub lists runs newest first.
  const run = (data.workflow_runs ?? []).find((each) => each.head_sha === parent);
  if (!run || run.status !== "completed") return false;
  if (CHECKED.has(run.conclusion)) return true;
  if (run.conclusion !== "cancelled") return false;
  const jobs = await github.paginate(github.rest.actions.listJobsForWorkflowRun, {
    ...repo,
    run_id: run.id,
    filter: "latest",
    per_page: 100,
  });
  return leftToNextBatch(jobs);
}

/**
 * How main's check treats a push that merged batch pull request `pull`, from
 * the pushed files' `tree`, the pull request's runs newest first, each with
 * its latest jobs, its changed `files` with their `total`, and every file
 * under .github/ in the pushed version (`checkFiles`, path to text):
 * - covered: a run passed on exactly these files, and either the batch
 *   changed no check file that run reads, or that run ran every job main's
 *   full check runs and passed each outright (ranMainCheck);
 * - partial: a run passed on exactly these files, the batch changed a check
 *   file that run reads, and it did not pass every job main's full check
 *   runs outright: `lanes` names the lanes of main's full check that are no
 *   journey lanes and that run did not pass on its first try, which main
 *   reruns, and `journeys` the journey lanes it did not pass on its first
 *   try, which the alpha reruns;
 * - full otherwise: main moved under the batch, or no run passed.
 * The pushed version is the batch's whenever a run passed on its tree, so
 * its check files are the ones that run read.
 */
export function sortBatchPull({ tree, pull, runs, files, total, checkFiles }) {
  const named = pull === undefined ? "the batch pull request" : `batch pull request #${pull}`;
  const run = runs.find((candidate) => batchPullTree(candidate.jobs) === tree);
  if (!run)
    return { kind: "full", reason: `No run of ${named} passed on exactly these files, so main's full check runs.` };
  const changed = changedCheckFiles(files, total, batchRunCheckFiles(checkFiles), windowsOnlyCheckFiles(checkFiles));
  if (changed?.length === 0)
    return { kind: "covered", run: run.id, reason: `Batch run ${run.id} passed on exactly these files.` };
  const which =
    changed === null
      ? "GitHub listed only part of its files, so it may have changed a check file its own run reads"
      : `it changed ${changed.join(", ")}, which its own run reads`;
  if (ranMainCheck(run.jobs))
    return {
      kind: "covered",
      run: run.id,
      reason: `Batch run ${run.id} passed on exactly these files and passed every job main's full check runs outright; ${which}.`,
    };
  const firstTry = batchFirstTry(run.jobs);
  const lanes = MAIN_LANES.filter((lane) => !firstTry.has(lane));
  const journeys = JOURNEY_LANES.filter((lane) => !firstTry.has(lane));
  const listed = (each) => (each.length === 0 ? "none" : each.join(", "));
  return {
    kind: "partial",
    run: run.id,
    lanes,
    journeys,
    reason: `Batch run ${run.id} passed on exactly these files, but ${which}, and that run did not pass every job main's full check runs outright, so main reruns only the lanes it did not pass on its first try: ${listed(lanes)}; the alpha reruns the journey lanes it did not pass on its first try: ${listed(journeys)}.`,
  };
}

/** A merged batch pull request's sort: its own runs on its version, their latest jobs, and the files it changed. */
async function readBatchPull(github, repo, pull, tree, checkFiles) {
  const repository = `${repo.owner}/${repo.repo}`;
  const { data: whole } = await github.rest.pulls.get({ ...repo, pull_number: pull.number });
  const files = await github.paginate(github.rest.pulls.listFiles, {
    ...repo,
    pull_number: pull.number,
    per_page: 100,
  });
  const listed = await github.paginate(github.rest.actions.listWorkflowRuns, {
    ...repo,
    workflow_id: BATCH_PULL_RUN.split("/").pop(),
    head_sha: pull.head.sha,
    event: "pull_request",
    per_page: 100,
  });
  const runs = [];
  for (const run of listed) {
    if (!isBatchPullRun(run, repository) || run.head_sha !== pull.head.sha) continue;
    const jobs = await github.paginate(github.rest.actions.listJobsForWorkflowRun, {
      ...repo,
      run_id: run.id,
      filter: "latest",
      per_page: 100,
    });
    runs.push({ id: run.id, jobs });
  }
  return sortBatchPull({ tree, pull: pull.number, runs, files, total: whole.changed_files, checkFiles });
}

/**
 * main.yml's sort: reads the pull request the pushed commit merged and, for
 * a batch pull request, its own run and the files it changed, against the
 * pushed version's `checkFiles` (readCheckFiles). A push that merged an
 * outside pull request on an accounted commit is left to the next batch; any
 * other push gets the full check. Each answer carries its `reason`.
 */
export async function readMainPush(github, repo, { sha, tree, checkFiles }) {
  const repository = `${repo.owner}/${repo.repo}`;
  const pull = await mergedPull(github, repo, sha);
  if (pull && isBatchPull(pull, repository)) return readBatchPull(github, repo, pull, tree, checkFiles);
  if (pull && isOutsidePull(pull, repository)) {
    if (await parentAccounted(github, repo, sha))
      return {
        kind: "outside",
        pull: pull.number,
        reason: `This push merged outside pull request #${pull.number}, so it is left to the next batch.`,
      };
    return {
      kind: "full",
      reason: `This push merged outside pull request #${pull.number}, and main's check never accounted for the commit before it, so main's full check runs.`,
    };
  }
  return {
    kind: "full",
    reason: pull
      ? `This push merged pull request #${pull.number}, which is no batch pull request, so main's full check runs.`
      : "GitHub named no pull request this commit merged, so main's full check runs.",
  };
}
