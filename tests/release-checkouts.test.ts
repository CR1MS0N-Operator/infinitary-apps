import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { hostEnv } from "../src/core/hostEnv";
import { loadYamlFile } from "./helpers/releaseWorkflows";
import { scratchDir } from "./helpers/scratchDirs";

/**
 * The release's narrowed checkouts, the velocity review's fix 3 (the
 * captain's pick "narrow the release checkouts"): the notes and phone jobs
 * read only main, the release tags and their own commits, never the
 * repository's thousand task branches. Each step runs as a runner runs it,
 * against a real git repository standing in for origin.
 */

type Step = { id?: string; name?: string; env?: Record<string, string>; run?: string };
const release = loadYamlFile(".github/workflows/release.yml") as {
  jobs: Record<string, { steps: Step[] }>;
};
const firstCheckout = (job: string) => {
  const step = release.jobs[job]?.steps.find((candidate) => candidate.id === "checkout");
  if (!step) throw new Error(`release.yml's ${job} job has no checkout`);
  return step;
};
const git = (cwd: string, ...args: string[]) => {
  const result = spawnSync("git", args, { cwd, env: hostEnv(), encoding: "utf8" });
  expect(result.status, result.stderr).toBe(0);
  return result.stdout.trim();
};

describe("the release's narrowed checkouts", () => {
  it("check out the commits their jobs read", () => {
    expect(firstCheckout("notes").env).toEqual({
      TOKEN: "${{ github.token }}",
      COMMIT: "${{ needs.resolve.outputs.source_commit }}",
    });
    expect(firstCheckout("phone").env).toEqual({
      TOKEN: "${{ github.token }}",
      COMMIT: "${{ github.sha }}",
      ALSO: "${{ needs.resolve.outputs.source_commit }}",
    });
  });

  it.each(["notes", "phone"])(
    "the %s job fetches main, the release tags and its commits alone",
    (job) => {
      const step = firstCheckout(job);
      const folder = scratchDir("infinitary-release-checkout-");
      try {
        const work = join(folder, "work");
        const checked = join(folder, "checked");
        git(folder, "init", "-q", "--bare", "-b", "main", join(folder, "origin.git"));
        git(folder, "clone", "-q", join(folder, "origin.git"), work);
        git(work, "config", "user.email", "test@example.com");
        git(work, "config", "user.name", "Test");
        git(work, "checkout", "-q", "-b", "main");
        git(work, "commit", "--allow-empty", "-q", "-m", "first");
        const first = git(work, "rev-parse", "HEAD");
        for (const tag of ["v0.8.13", "v0.8.14-alpha.113", "phone-v0.26.0"]) git(work, "tag", tag);
        git(work, "commit", "--allow-empty", "-q", "-m", "main later");
        const main = git(work, "rev-parse", "HEAD");
        // A release source may sit on a branch other than main, which the
        // checkout fetches by its commit alone.
        git(work, "checkout", "-q", "-b", "inf/source", first);
        writeFileSync(join(work, "notes.md"), "notes\n");
        git(work, "add", "notes.md");
        git(work, "commit", "-q", "-m", "the release source");
        const source = git(work, "rev-parse", "HEAD");
        git(work, "checkout", "-q", "-b", "inf/other", first);
        git(work, "commit", "--allow-empty", "-q", "-m", "another task");
        git(work, "push", "-q", "--all", "origin");
        git(work, "push", "-q", "--tags", "origin");
        mkdirSync(checked);
        // A file an earlier try left, which the step clears.
        writeFileSync(join(checked, ".left"), "left\n");
        // The notes check the release source; the phone job checks out the
        // workflow's own commit, main's newest, and reads the source beside it.
        const commits = job === "notes" ? { COMMIT: source } : { COMMIT: main, ALSO: source };
        const result = spawnSync(
          "bash",
          ["--noprofile", "--norc", "-e", "-c", step.run ?? "false"],
          {
            cwd: checked,
            env: {
              ...hostEnv(),
              TOKEN: "token-of-this-run",
              ...commits,
              GITHUB_SERVER_URL: folder,
              GITHUB_REPOSITORY: "origin.git",
            },
            encoding: "utf8",
          },
        );
        expect(result.status, result.stderr).toBe(0);
        expect(
          git(checked, "for-each-ref", "--format=%(refname) %(objectname)").split("\n"),
        ).toEqual([
          `refs/remotes/origin/main ${main}`,
          `refs/tags/v0.8.13 ${first}`,
          `refs/tags/v0.8.14-alpha.113 ${first}`,
        ]);
        expect(git(checked, "rev-parse", "HEAD")).toBe(commits.COMMIT);
        expect(git(checked, "cat-file", "-t", source)).toBe("commit");
        expect(git(checked, "rev-parse", "--is-shallow-repository")).toBe("false");
        if (job === "notes")
          expect(readFileSync(join(checked, "notes.md"), "utf8")).toBe("notes\n");
        expect(git(checked, "status", "--porcelain")).toBe("");
        // The token went with the fetch alone, so no later step finds it saved.
        expect(git(checked, "config", "--list", "--local")).not.toContain("extraheader");
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    },
  );
});
