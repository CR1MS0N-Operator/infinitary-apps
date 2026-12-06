import { describe, expect, it } from "vitest";
import { loadYamlFile, workflowValue } from "./helpers/releaseWorkflows";

// alpha.100's Ubuntu 24.04 host check took 66 minutes to fetch the 1.19 GB
// linux-packages artifact that the cut's other Linux jobs fetched in one or
// two, and nothing limited it, so the alpha waited 41 minutes. Every job that
// fetches the packages through .github/actions/linux-packages now gives a
// fetch a time limit and fetches once more from the start after one that ran
// out or failed.

type Step = {
  id?: string;
  name?: string;
  if?: string;
  uses?: string;
  with?: Record<string, string>;
  "timeout-minutes"?: number;
  "continue-on-error"?: boolean;
};
type Workflow = { jobs: Record<string, { steps?: Step[] }> };

const linuxPackages = loadYamlFile(".github/workflows/linux-packages.yml") as Workflow;
const release = loadYamlFile(".github/workflows/release.yml") as Workflow;

const FETCHERS = [
  {
    name: "linux-packages.yml's check job",
    steps: linuxPackages.jobs.check?.steps ?? [],
    chips: 1,
  },
  {
    name: "linux-packages.yml's check-arm64 job",
    steps: linuxPackages.jobs["check-arm64"]?.steps ?? [],
    chips: 1,
  },
  { name: "release.yml's upload job", steps: release.jobs.upload?.steps ?? [], chips: 2 },
  {
    name: "release.yml's rehearsal publication job",
    steps: release.jobs.publish?.steps ?? [],
    chips: 2,
  },
];

const usesTheAction = (step: Step) =>
  step.uses?.endsWith(".github/actions/linux-packages") === true;

/**
 * Which of the job's fetches run, in order, when each one that runs ends as
 * `outcomes` says, read as GitHub Actions reads their conditions, on a
 * rehearsal where a job fetches only then. A step that fails without
 * continue-on-error stops the job.
 */
function fetchesThatRun(steps: Step[], outcomes: Array<"success" | "failure">): number[] {
  const fetches = steps.filter(usesTheAction);
  const ran: number[] = [];
  const context: Record<string, { outcome: string }> = {};
  let failed = false;
  for (const [index, step] of fetches.entries()) {
    const status = { success: !failed, failure: failed, always: true, cancelled: false };
    const runs =
      step.if === undefined
        ? !failed
        : workflowValue(
            `success() && (${step.if.replace(/^\$\{\{\s*([\s\S]*?)\s*\}\}$/, "$1")})`,
            { steps: context, needs: { resolve: { outputs: { dry_run: "true" } } } },
            status,
          ) === true;
    if (!runs) continue;
    const outcome = outcomes[ran.length] ?? "success";
    ran.push(index);
    if (step.id) context[step.id] = { outcome };
    if (outcome === "failure" && step["continue-on-error"] !== true) failed = true;
  }
  return ran;
}

describe("a fetch of the Linux packages that runs long", () => {
  for (const { name, steps, chips } of FETCHERS) {
    it(`is limited in time in ${name}, each try`, () => {
      const fetches = steps.filter(usesTheAction);
      expect(fetches).toHaveLength(chips * 2);
      for (const step of fetches) expect(step["timeout-minutes"]).toBeGreaterThan(0);
      // Each chip's retry fetches the same packages into the same folder as its first try.
      for (let i = 0; i < chips; i++) {
        expect(fetches[i * 2 + 1]?.with).toEqual(fetches[i * 2]?.with);
      }
    });

    it(`is fetched once more in ${name} after the first try ran out or failed`, () => {
      const expected = Array.from({ length: chips * 2 }, (_, i) => i);
      const outcomes = Array.from({ length: chips }, () => ["failure", "success"] as const).flat();
      expect(fetchesThatRun(steps, outcomes)).toEqual(expected);
    });

    it(`is fetched once in ${name} when the first try finishes`, () => {
      const expected = Array.from({ length: chips }, (_, i) => i * 2);
      const outcomes = Array.from({ length: chips }, () => "success" as const);
      expect(fetchesThatRun(steps, outcomes)).toEqual(expected);
    });
  }

  it("fetches nothing in a publishing release's publication job, which reads the published copies", () => {
    const fetches = (release.jobs.publish?.steps ?? []).filter(usesTheAction);
    expect(fetches).toHaveLength(4);
    for (const step of fetches)
      expect(
        workflowValue(String(step.if), {
          steps: {
            packages: { outcome: "failure" },
            "packages-arm64": { outcome: "failure" },
          },
          needs: { resolve: { outputs: { dry_run: "false" } } },
        }),
      ).toBe(false);
  });
});
