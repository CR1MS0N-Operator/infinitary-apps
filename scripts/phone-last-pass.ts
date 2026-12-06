import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Fix 4 of the daily velocity review (the captain's "After a pass, let a phone request find its last pass itself"): an
 * affected phone request on a branch that names no `last_pass` takes the version of the branch's newest affected request
 * that passed, so only the change's own edits since it choose its parts (docs/testing.md, "The phone check on request").
 * `phone.yml`'s `run-name` gives exactly such a request this title; any other run on the branch, one of named parts,
 * one device, wait clocks or tools, keeps the workflow's own name and is never taken as a pass.
 */
export const AFFECTED_REQUEST_TITLE = "phone · affected request";

export type PhoneRun = { id: number; head_sha: string; display_title: string; status: string; conclusion: string | null };

/**
 * The version of the newest passing affected request among `runs` that started before the run `current`, so a full
 * rerun of a request finds the pass its first attempt found. Undefined when none passed, which leaves the whole change
 * compared.
 */
export function lastPass(runs: readonly PhoneRun[], current: number): { commit: string; run: number } | undefined {
  const passed = runs
    .filter((run) => run.id < current && run.display_title === AFFECTED_REQUEST_TITLE && run.status === "completed" &&
      run.conclusion === "success" && /^[0-9a-f]{40}$/.test(run.head_sha))
    .sort((a, b) => b.id - a.id)[0];
  return passed && { commit: passed.head_sha, run: passed.id };
}

// The request job waits on this read before a phone Mac is taken, so it ends within this many seconds.
const DEADLINE_MS = 20_000;

async function main(): Promise<void> {
  const env = process.env;
  const summary = (line: string) => { if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${line}\n`); };
  if (env.LAST_PASS) { console.log(`commit=${env.LAST_PASS}`); return; }
  // A request of every part, or of named parts, compares nothing, and an explicit full request opts out this way.
  if (env.AFFECTED !== "true" || env.REQUESTED_PARTS) { console.log("commit="); return; }
  const api = env.GITHUB_API_URL || "https://api.github.com";
  const query = new URLSearchParams({ branch: env.BRANCH ?? "", event: "workflow_dispatch", status: "success", per_page: "100" });
  let found: ReturnType<typeof lastPass>;
  try {
    const answer = await fetch(`${api}/repos/${env.GITHUB_REPOSITORY}/actions/workflows/phone.yml/runs?${query}`, {
      headers: { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", Authorization: `Bearer ${env.RUNS_TOKEN}` },
      signal: AbortSignal.timeout(DEADLINE_MS),
    });
    if (!answer.ok) throw new Error(`GitHub answered ${answer.status}`);
    found = lastPass(((await answer.json()) as { workflow_runs: PhoneRun[] }).workflow_runs, Number(env.GITHUB_RUN_ID));
  } catch (error) {
    // An unread record finds no pass, so the whole change is compared, as before a pass.
    console.error(`::warning title=Last pass unread::Could not read this branch's phone runs (${(error as Error).message}), so the whole change is compared.`);
    console.log("commit=");
    return;
  }
  summary(found
    ? `Last pass found on the branch: ${found.commit}, run ${found.run}.`
    : "No affected request passed on this branch before; the whole change is compared.");
  console.log(`commit=${found?.commit ?? ""}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
