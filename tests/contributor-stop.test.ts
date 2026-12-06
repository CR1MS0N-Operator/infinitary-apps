import { describe, expect, it } from "vitest";
import {
  githubScript,
  loadYamlFile,
  workflowString,
  workflowValue,
} from "./helpers/releaseWorkflows";

// Contributor run 46701845511, attempt 2: Linux parallel group 5 failed before the native Mac job started.
const run = {
  id: 46701845511,
  run_attempt: 2,
  path: ".github/workflows/contributors.yml",
  event: "pull_request",
  head_repository: { full_name: "contributor/infinitary-apps" },
};
const repository = "infinitary-labs/infinitary-apps";
const workflow = loadYamlFile(".github/workflows/contributor-stop.yml") as {
  on: { workflow_run: { types: string[]; workflows: string[] } };
  jobs: {
    watch: {
      if: string;
      steps: { id: string; with: { script: string } }[];
      outputs: { failed: string };
    };
    stop: {
      if: string;
      strategy: { matrix: { call: string[] } };
      concurrency: { group: string; "cancel-in-progress": boolean };
    };
  };
};
const { watch, stop } = workflow.jobs;
const checks = loadYamlFile(".github/workflows/contributors.yml") as {
  name: string;
  jobs: Record<string, { uses?: string; concurrency?: string }>;
};
const context = {
  repo: { owner: "infinitary-labs", repo: "infinitary-apps" },
  payload: { workflow_run: run },
};
const actions = { listJobsForWorkflowRunAttempt: Symbol("attempt jobs") };

async function replay(failed: boolean) {
  const step = watch.steps[0]!;
  const execute = githubScript(step.with.script, ["github", "context", "core", "setTimeout"]);
  let reads = 0;
  const scoped = (params: object) =>
    expect(params).toMatchObject({
      ...context.repo,
      run_id: run.id,
      attempt_number: run.run_attempt,
    });
  const github = {
    rest: {
      actions: {
        ...actions,
        getWorkflowRunAttempt: async (params: object) => {
          scoped(params);
          if (reads > 2) throw new Error("Read past the end of the attempt");
          return { data: { status: reads >= 2 ? "completed" : "in_progress" } };
        },
      },
    },
    paginate: async (method: unknown, params: object) => {
      expect(method).toBe(actions.listJobsForWorkflowRunAttempt);
      scoped(params);
      const ended = ++reads === 2 && failed;
      return [
        {
          id: 145290635976,
          status: ended ? "completed" : "in_progress",
          conclusion: ended ? "failure" : null,
        },
        { id: 145290635187, status: "queued", conclusion: null },
        { id: 145290580991, status: "completed", conclusion: "skipped" },
        { id: 145290635322, status: "completed", conclusion: "success" },
      ];
    },
  };
  const result = await execute(github, context, { info: () => {} }, (resume: () => void) =>
    resume(),
  );
  const output = workflowString(watch.outputs.failed, {
    steps: { [step.id]: { outputs: { result: JSON.stringify(result) } } },
  });
  return {
    reads,
    stops: workflowValue(stop.if, { needs: { watch: { outputs: { failed: output } } } }),
  };
}

describe("stopping a failed contributor attempt", () => {
  it("watches only the contributor workflow starting an outside pull request attempt", () => {
    expect(workflow.on.workflow_run).toEqual({ workflows: [checks.name], types: ["in_progress"] });
    const starts = (overrides: object) =>
      workflowValue(watch.if, {
        github: { repository, event: { workflow_run: { ...run, ...overrides } } },
      });
    expect(starts({})).toBe(true);
    for (const overrides of [
      { head_repository: { full_name: repository } },
      { event: "push" },
      { path: ".github/workflows/batch-pull-request.yml" },
      { head_repository: null },
    ])
      expect(starts(overrides)).toBe(false);
  });
  it("requests stops at the Linux failure, not at a skipped job or the end of a healthy attempt", async () => {
    expect(await replay(true)).toEqual({ reads: 2, stops: true });
    expect(await replay(false)).toEqual({ reads: 2, stops: false });
  });
  it("cancels every reusable check call in that run and attempt, never another one's", () => {
    const calls = Object.entries(checks.jobs).filter(([, job]) => job.uses);
    const target = stop.strategy.matrix.call.map((call) =>
      workflowString(stop.concurrency.group, {
        github: { event: { workflow_run: run } },
        matrix: { call },
      }),
    );
    expect(stop.concurrency["cancel-in-progress"]).toBe(true);
    for (const run_id of [run.id, 47416091746])
      for (const run_attempt of [1, 2]) {
        const groups = calls.map(([, job]) =>
          workflowString(job.concurrency ?? "", { github: { run_id, run_attempt } }),
        );
        if (run_id === run.id && run_attempt === run.run_attempt)
          expect(target.toSorted()).toEqual(groups.toSorted());
        else expect(groups.filter((group) => target.includes(group))).toEqual([]);
      }
  });
});
