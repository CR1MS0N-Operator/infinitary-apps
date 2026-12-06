import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { recordMacRecovery } from "../scripts/batch-mac-retry.mjs";
import { batchMacReplacements } from "../scripts/batch-pull.mjs";
import { GitHubChecks } from "../src/core/forge/providers/github/checkReads";
import { jobStarts, loadYamlFile, workflowValue } from "./helpers/releaseWorkflows";

const [refusal] = JSON.parse(
  readFileSync(
    new URL("./fixtures/unplaced-jobs/mac-placement-probe.json", import.meta.url),
    "utf8",
  ),
) as [
  {
    job: {
      id: number;
      run_id: number;
      run_attempt: number;
      status: string;
      conclusion: string;
      name: string;
    };
    messages: string[];
  },
];

const sha = "37ad9a6f69619804faa1a641f5c318e00bf93ae8";

it("reads a hosted refusal when GitHub reports an abandoned dependency (INF-8061, fix 3)", () => {
  const workflow = loadYamlFile(".github/workflows/batch-checks.yml") as {
    jobs: Record<string, { if: string }>;
  };
  const read = workflow.jobs["read-mac-retry"];
  if (!read) throw new Error("The batch must read allocation cancellations");
  const contexts = { needs: { sweep: { result: "abandoned" } } };
  const status = { success: false, failure: false, always: true, cancelled: false };
  expect(workflowValue(read.if, contexts, status)).toBe(true);
  expect(workflowValue(read.if, contexts, { ...status, cancelled: true })).toBe(false);
});

// Batch run 46905184066 read two lanes GitHub never placed, yet its retry
// never started: GitHub read the retry's condition as success() && ...
it("starts the retry after a refusal, though the sweep before its reading did not pass", () => {
  const workflow = loadYamlFile(".github/workflows/batch-checks.yml") as {
    jobs: Record<string, { if: string }>;
  };
  const retry = workflow.jobs["mac-retry"];
  if (!retry) throw new Error("The batch must retry allocation cancellations");
  const read = (lanes: string) => ({ needs: { "read-mac-retry": { outputs: { lanes } } } });
  const status = { success: false, failure: false, always: true, cancelled: false };
  expect(jobStarts(retry.if, read('["parallel-1","parallel-2"]'), status)).toBe(true);
  expect(jobStarts(retry.if, read("[]"), status)).toBe(false);
  expect(jobStarts(retry.if, read(""), status)).toBe(false);
  expect(jobStarts(retry.if, read('["parallel-1"]'), { ...status, cancelled: true })).toBe(false);
});

it("clears only a verified hosted-runner allocation cancellation for any project workflow (INF-9410, INF-8104)", async () => {
  // Exercise an unrelated project's workflow and job names to prove the shipped reader
  // depends on no repository-specific workflow file or job names.
  const repository = "octo/meter";
  const root = `/repos/${repository}`;
  const run = {
    id: refusal.job.run_id,
    run_attempt: refusal.job.run_attempt,
    check_suite_id: 126358653098,
    workflow_id: 437395015,
    run_number: 1,
    event: "pull_request",
    path: ".github/workflows/ci.yml",
    head_branch: "infinitary-batch/423da1bf",
    head_repository: { full_name: repository },
    pull_requests: [{ number: 91 }],
    status: "completed",
    conclusion: "failure",
  };
  const pull = { number: 91, url: null, headSha: sha, branch: run.head_branch };
  const original = { ...refusal.job, name: "Build and test (macOS)" };
  const completed = {
    run_id: run.id,
    run_attempt: run.run_attempt,
    status: "completed",
    conclusion: "success",
  };
  const retry = {
    ...completed,
    id: 142922293383,
    name: "Retry build and test (macOS)",
  };
  const proof = {
    ...completed,
    id: 142921852529,
    name: "Allocation recovery [infinitary-recovery]",
  };
  const unrelated = {
    ...completed,
    id: 139601554008,
    name: "Lint",
    conclusion: "failure",
  };
  const jobs = [original, retry, proof, unrelated];

  async function read(
    changed: { [K in keyof typeof run]?: (typeof run)[K] } = {},
    rows = jobs,
    originalMessages = refusal.messages,
    proofMessages = [`infinitary-recovered: ${original.id}->${retry.id}`],
    attemptComplete = true,
  ) {
    const routes = new Map<string, unknown>([
      [
        `${root}/commits/${sha}/check-runs`,
        {
          check_runs: rows.map((job) => ({
            ...job,
            check_suite: { id: run.check_suite_id },
            app: { slug: "github-actions" },
          })),
        },
      ],
      [`${root}/commits/${sha}/status`, { statuses: [] }],
      [`${root}/actions/runs`, { workflow_runs: [{ ...run, ...changed }], total_count: 1 }],
      [
        `${root}/actions/runs/${run.id}/attempts/${changed.run_attempt ?? run.run_attempt}/jobs`,
        { jobs: rows },
      ],
      [
        `${root}/check-runs/${original.id}/annotations`,
        originalMessages.map((message) => ({ message })),
      ],
      [`${root}/check-runs/${proof.id}/annotations`, proofMessages.map((message) => ({ message }))],
    ]);
    const get = async (path: string) => {
      const key = path.split("?")[0] ?? "";
      if (!routes.has(key)) throw new Error(`Unexpected read: ${key}`);
      return routes.get(key);
    };
    const forge = new GitHubChecks({
      place: "GitHub",
      repoPath: root,
      source: repository,
      read: get,
      pages: async (path, itemsOf) => ({
        complete: !path.includes("/attempts/") || attemptComplete,
        items: itemsOf(await get(path)),
      }),
    });
    const result = await forge.read(pull);
    return result.items
      .filter((item) => [original.name, unrelated.name].includes(item.name))
      .map(({ state }) => state);
  }

  await expect(read({ status: "in_progress" }, [original, unrelated])).resolves.toEqual([
    "pending",
    "failure",
  ]);

  // Bounded check: all 2^8 = 256 combinations of the 8 independent recovery gates.
  const gates = [
    "attempt",
    "pages",
    "annotation",
    "proofJob",
    "proofAnnotation",
    "replacement",
    "distinctReplacement",
    "notStopped",
  ] as const;
  for (let missing = 0; missing < 2 ** gates.length; missing++) {
    const absent = new Set(gates.filter((_, bit) => missing & (1 << bit)));
    const rows = jobs
      .filter((job) => !(job === proof && absent.has("proofJob")))
      .map((job) =>
        job === retry && absent.has("replacement") ? { ...job, conclusion: "failure" } : job,
      );
    const proofMessages = absent.has("proofAnnotation")
      ? []
      : absent.has("distinctReplacement")
        ? [`infinitary-recovered: ${original.id}->${proof.id}`]
        : [`infinitary-recovered: ${original.id}->${retry.id}`];
    const result = await read(
      {
        run_attempt: absent.has("attempt") ? run.run_attempt + 1 : run.run_attempt,
        conclusion: absent.has("notStopped") ? "cancelled" : run.conclusion,
      },
      rows,
      absent.has("annotation") ? [] : refusal.messages,
      proofMessages,
      !absent.has("pages"),
    );
    expect(result, [...absent].join(", ") || "all gates present").toEqual([
      missing === 0 ? "success" : "cancelled",
      "failure",
    ]);
  }
});

it("records this repository's batch Mac recovery in the generic format and reads it back (INF-8104, INF-9410)", async () => {
  const repository = "infinitary-labs/infinitary-apps";
  const root = `/repos/${repository}`;
  const batch = "Merge batch · Batch checks / Merge batch · ";
  const lane = "Native tests, replay and package (Mac)";
  const run = {
    id: refusal.job.run_id,
    run_attempt: refusal.job.run_attempt,
    check_suite_id: 126358653098,
    workflow_id: 437395015,
    run_number: 1,
    event: "pull_request",
    path: ".github/workflows/batch-pull-request.yml",
    head_branch: "infinitary-batch/423da1bf",
    head_repository: { full_name: repository },
    pull_requests: [{ number: 91 }],
    status: "completed",
    conclusion: "failure",
  };
  const original = { ...refusal.job, name: `${batch}Desktop checks / Merge batch · ${lane}` };
  const completed = {
    run_id: run.id,
    run_attempt: run.run_attempt,
    status: "completed",
    conclusion: "success",
  };
  const retry = {
    ...completed,
    id: 142922293383,
    name: `${batch}Hosted Mac allocation retry / Merge batch · ${lane}`,
  };
  const verdict = {
    ...completed,
    id: 142929290730,
    name: `${batch}Batch passed (tree 51fe1f7d6b371abdc587474670e53ee77a356b1c; base ${sha})`,
  };
  const proof = {
    ...completed,
    id: 142921852529,
    name: `${batch}Hosted Mac allocation recovered [${original.id}] [infinitary-recovery]`,
  };
  const jobs = [original, retry, verdict, proof];

  // Repo script emits the generic notice from the attempt's jobs.
  const notices: string[] = [];
  await recordMacRecovery({
    github: {
      paginate: async () => jobs,
      rest: { actions: { listJobsForWorkflowRunAttempt: () => undefined } },
    },
    context: { repo: { owner: "infinitary-labs", repo: "infinitary-apps" }, runId: run.id },
    core: { notice: (message: string) => notices.push(message) },
    attempt: run.run_attempt,
    replaced: [original.id],
  });
  expect(notices).toEqual([`infinitary-recovered: ${original.id}->${retry.id}`]);

  // Repo alpha-proof reader recognizes the proof job with the [infinitary-recovery] suffix.
  expect(batchMacReplacements(jobs, run.run_attempt)).toEqual(new Set([original.id]));

  // Missing passing retry fails recordMacRecovery instead of emitting a false recovery.
  await expect(
    recordMacRecovery({
      github: {
        paginate: async () => [original, { ...retry, conclusion: "failure" }, verdict, proof],
        rest: { actions: { listJobsForWorkflowRunAttempt: () => undefined } },
      },
      context: { repo: { owner: "infinitary-labs", repo: "infinitary-apps" }, runId: run.id },
      core: { notice: () => undefined },
      attempt: run.run_attempt,
      replaced: [original.id],
    }),
  ).rejects.toThrow(/No passing same-attempt retry job/);

  // Feed the emitted notice into GitHubChecks to confirm end-to-end recovery.
  const routes = new Map<string, unknown>([
    [
      `${root}/commits/${sha}/check-runs`,
      {
        check_runs: jobs.map((job) => ({
          ...job,
          check_suite: { id: run.check_suite_id },
          app: { slug: "github-actions" },
        })),
      },
    ],
    [`${root}/commits/${sha}/status`, { statuses: [] }],
    [`${root}/actions/runs`, { workflow_runs: [run], total_count: 1 }],
    [`${root}/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs`, { jobs }],
    [
      `${root}/check-runs/${original.id}/annotations`,
      refusal.messages.map((message) => ({ message })),
    ],
    [`${root}/check-runs/${proof.id}/annotations`, notices.map((message) => ({ message }))],
  ]);
  const get = async (path: string) => {
    const key = path.split("?")[0] ?? "";
    if (!routes.has(key)) throw new Error(`Unexpected read: ${key}`);
    return routes.get(key);
  };
  const forge = new GitHubChecks({
    place: "GitHub",
    repoPath: root,
    source: repository,
    read: get,
    pages: async (path, itemsOf) => ({ complete: true, items: itemsOf(await get(path)) }),
  });
  const result = await forge.read({ number: 91, url: null, headSha: sha, branch: run.head_branch });
  expect(result.items.find((item) => item.name === original.name)?.state).toBe("success");
});
