/**
 * Checks whether an outside pull request author's completed approval-gated
 * runs include at least one run that concluded success, failure or skipped
 * with at least one job (INF-9438 part 2, docs/outside-intake.md "The send task").
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

export const QUALIFYING_CONCLUSIONS = new Set(["success", "failure", "skipped"]);

function actorLoginOf(run) {
  if (!run || typeof run !== "object") return null;
  if (typeof run.actor === "string") return run.actor;
  if (run.actor && typeof run.actor.login === "string") return run.actor.login;
  if (run.triggering_actor && typeof run.triggering_actor.login === "string") {
    return run.triggering_actor.login;
  }
  return null;
}

function jobsCountOf(run, jobsMap) {
  const fromMap = jobsMap && run?.id != null ? jobsMap[String(run.id)] : undefined;
  const resolveEntry = (entry) => {
    if (typeof entry === "number" && Number.isInteger(entry) && entry >= 0) return entry;
    if (entry && typeof entry === "object") {
      if (typeof entry.total_count === "number" && Number.isInteger(entry.total_count) && entry.total_count >= 0) {
        return entry.total_count;
      }
      if (Array.isArray(entry.jobs)) return entry.jobs.length;
    }
    return null;
  };
  if (fromMap !== undefined) return resolveEntry(fromMap);
  if (typeof run?.jobs_count === "number" && Number.isInteger(run.jobs_count) && run.jobs_count >= 0) {
    return run.jobs_count;
  }
  if (typeof run?.total_count === "number" && Number.isInteger(run.total_count) && run.total_count >= 0) {
    return run.total_count;
  }
  if (Array.isArray(run?.jobs)) return run.jobs.length;
  return null;
}

/**
 * Evaluates completed runs and their job counts for prior-run eligibility.
 * Only `event === "pull_request"`, `status === "completed"`, conclusion in
 * `success | failure | skipped`, and `jobsCount >= 1` qualify.
 */
export function checkPriorRun({ runs, jobsMap = null, actor }) {
  const list = Array.isArray(runs)
    ? runs
    : runs && Array.isArray(runs.workflow_runs)
      ? runs.workflow_runs
      : null;
  if (!list) {
    return {
      ok: false,
      qualified: false,
      qualifyingRuns: [],
      missingJobCounts: [],
      error: "Input must be an array of runs or an object with workflow_runs.",
    };
  }

  const expectedActor = actor ? String(actor).replace(/^@/, "").toLowerCase() : null;
  const qualifyingRuns = [];
  const missingJobCounts = [];

  for (const run of list) {
    if (!run || typeof run !== "object") continue;
    if (run.event !== "pull_request") continue;
    if (run.status !== "completed") continue;
    if (!QUALIFYING_CONCLUSIONS.has(run.conclusion)) continue;
    if (expectedActor) {
      const login = actorLoginOf(run);
      if (!login || login.toLowerCase() !== expectedActor) continue;
    }
    const jobsCount = jobsCountOf(run, jobsMap);
    if (jobsCount === null) {
      if (run.id != null) missingJobCounts.push(run.id);
      continue;
    }
    if (jobsCount >= 1) {
      qualifyingRuns.push({
        id: run.id ?? null,
        name: run.name ?? null,
        conclusion: run.conclusion,
        jobsCount,
      });
    }
  }

  const qualified = qualifyingRuns.length > 0;
  return {
    ok: qualified,
    qualified,
    qualifyingRuns,
    missingJobCounts,
  };
}

function main() {
  const { values } = parseArgs({
    options: {
      input: { type: "string" },
      jobs: { type: "string" },
      actor: { type: "string" },
      help: { type: "boolean", default: false },
    },
  });
  if (values.help) {
    console.log(
      [
        "Usage: node scripts/intake/prior-run.mjs [--input PATH] [--jobs PATH] [--actor LOGIN]",
        "Reads completed workflow runs JSON from --input or stdin and prints JSON { ok, qualified, qualifyingRuns, missingJobCounts }.",
        "Exits 0 when a completed pull_request run concluded success, failure or skipped with at least one job; exits 1 otherwise.",
      ].join("\n"),
    );
    return;
  }

  const rawRuns = values.input ? readFileSync(values.input, "utf8") : readFileSync(0, "utf8");
  let runs;
  let jobsMap = null;
  try {
    runs = JSON.parse(rawRuns);
    if (values.jobs) jobsMap = JSON.parse(readFileSync(values.jobs, "utf8"));
  } catch (error) {
    console.log(
      JSON.stringify(
        {
          ok: false,
          qualified: false,
          qualifyingRuns: [],
          missingJobCounts: [],
          error: `Invalid JSON input: ${error instanceof Error ? error.message : String(error)}`,
        },
        null,
        2,
      ),
    );
    process.exitCode = 1;
    return;
  }

  const result = checkPriorRun({ runs, jobsMap, actor: values.actor });
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}
