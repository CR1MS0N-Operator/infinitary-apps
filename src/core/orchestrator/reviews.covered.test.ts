import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { gitRepo } from "../../../tests/helpers/crewHarnessGit";
import { noSurfaceProof } from "../../../tests/helpers/liveValidation";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { readChangeReading } from "../workspace/changeReading";

// This file chains real git and is not about the utility-QoS clamp (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

// Real git and a crew harness per case: 1.2 s at the fastest (docs/test-cohorts.md).
vi.setConfig({ testTimeout: 10_000 });

// INF-8988's approved part 1, point 4: the first mate's review_of on a
// version a passed review already covers answers with that pass and starts
// no review (INF-8076, INF-7882 and INF-3797 started one anyway); a version
// whose neighbor lines moved still gets one.
describe("a review asked for on a version a pass covers", () => {
  async function passedBuilder(options: { proof?: "unread" | "accepted" } = {}) {
    const repo = gitRepo();
    const builder = fakeCrewmate();
    const reviewer = fakeCrewmate();
    const harness = setup(builder, { realWorkspace: true, crewmates: [reviewer] });
    const { repo: view } = await harness.repos.setup({
      kind: "adopt",
      path: repo.dir,
      name: repo.name,
    });
    harness.repos.configure(view.id, { delivery: "direct-pr" });
    const { taskId, started } = await harness.supervisor.intake.commission({
      title: "Fix the meter test",
      intent: intentOf("fix it"),
      repoId: view.id,
      shape: { rigor_ask: "reviewed" },
    });
    await started;
    await tick();
    const task = harness.tasks.get(taskId);
    const worktree = task?.worktreeDir;
    if (!task || !worktree) throw new Error(`${taskId} has no working copy yet.`);
    const git = (dir: string, ...args: string[]) =>
      execFileSync(
        "git",
        ["-C", dir, "-c", "user.name=Test", "-c", "user.email=test@localhost", ...args],
        { encoding: "utf8" },
      ).trim();
    const meter = [
      "const queue = meter.queue();",
      "queue.push(1);",
      "await queue.flush();",
      "expect(queue.read()).toBe(1);",
      "",
    ];
    writeFileSync(
      join(repo.dir, "meter.test.ts"),
      meter.join("\n").replace("await queue.flush();\n", ""),
    );
    git(repo.dir, "add", "meter.test.ts");
    git(repo.dir, "commit", "-m", "test: read the meter");
    git(worktree, "rebase", "main");
    writeFileSync(join(worktree, "meter.test.ts"), meter.join("\n"));
    git(worktree, "commit", "-am", "test: await the meter flush");
    const passed = git(worktree, "rev-parse", "HEAD");
    const reading = await readChangeReading(task.repoDir, passed);
    if (!reading) throw new Error("The passed version's change must be readable.");
    seedDelivery(harness.tasks, taskId, {
      reviewVerdict: "pass",
      reviewSha: passed,
      reviewChange: reading,
      reviewedAt: Date.now() - 60_000,
      // A proof run at the passed version, which no reviewer has read yet
      // or which the review accepted there.
      ...(options.proof === "unread"
        ? { liveValidation: { ...noSurfaceProof(passed), reviews: [] } }
        : options.proof === "accepted"
          ? { liveValidation: noSurfaceProof(passed) }
          : {}),
    });
    /** main moves, and the builder rebuilds its change on it, writing `rebuilt` where git cannot. */
    const mainMoves = (file: string, text: string, rebuilt?: string) => {
      writeFileSync(join(repo.dir, file), text);
      git(repo.dir, "add", file);
      git(repo.dir, "commit", "-m", "chore: move main");
      if (rebuilt === undefined) git(worktree, "rebase", "main");
      else {
        git(worktree, "reset", "-q", "--hard", "main");
        writeFileSync(join(worktree, "meter.test.ts"), rebuilt);
        git(worktree, "commit", "-am", "test: await the meter flush");
      }
      return git(worktree, "rev-parse", "HEAD");
    };
    // A review start still running when the file ends writes into the
    // harness's folder while it is removed, and the run's leak check fails.
    const askReview = async () => {
      const review = await harness.supervisor.intake.commission({
        title: "Review",
        intent: intentOf("fix it"),
        shape: { review_of: taskId },
      });
      await review.started;
      return review;
    };
    const reviews = () => harness.tasks.list().filter((record) => record.parentId === taskId);
    return { repo, taskId, passed, mainMoves, askReview, reviews, tasks: harness.tasks };
  }

  it("answers with the pass when the rebuilt version has the same lines", async () => {
    const built = await passedBuilder();
    try {
      const rebuilt = built.mainMoves("README.md", "Meter lab.\n");
      expect(rebuilt).not.toBe(built.passed);

      await expect(built.askReview()).rejects.toThrow(
        `Nothing was spawned. The passed review at ${built.passed.slice(0, 7)} already covers`,
      );
      expect(built.reviews()).toEqual([]);
      expect(built.tasks.get(built.taskId)?.delivery?.versionReadings?.[rebuilt]).toBe(
        built.tasks.get(built.taskId)?.delivery?.reviewChange,
      );
    } finally {
      built.repo.dispose();
    }
  });

  it("starts a review when a line next to the change moved", async () => {
    const built = await passedBuilder();
    try {
      // The line before the change moved on main; the builder resolved the clash by hand.
      built.mainMoves(
        "meter.test.ts",
        [
          "const queue = meter.queue();",
          "queue.push(2);",
          "expect(queue.read()).toBe(1);",
          "",
        ].join("\n"),
        [
          "const queue = meter.queue();",
          "queue.push(2);",
          "await queue.flush();",
          "expect(queue.read()).toBe(1);",
          "",
        ].join("\n"),
      );

      const { taskId: reviewId } = await built.askReview();
      expect(built.reviews().map((record) => record.id)).toEqual([reviewId]);
    } finally {
      built.repo.dispose();
    }
  });

  it("starts a review when the pass covers the version but its proof waits for a reader", async () => {
    const built = await passedBuilder({ proof: "unread" });
    try {
      built.mainMoves("README.md", "Meter lab.\n");

      const { taskId: reviewId } = await built.askReview();
      expect(built.reviews().map((record) => record.id)).toEqual([reviewId]);
    } finally {
      built.repo.dispose();
    }
  });

  // INF-9076's review (F1): a Careful task's proof accepted at the passed
  // version is accepted at a rebuild only by a review there that judges the
  // earlier run still reaches it.
  it("starts a review when the proof was accepted at the passed version only", async () => {
    const built = await passedBuilder({ proof: "accepted" });
    try {
      built.mainMoves("README.md", "Meter lab.\n");

      const { taskId: reviewId } = await built.askReview();
      expect(built.reviews().map((record) => record.id)).toEqual([reviewId]);
    } finally {
      built.repo.dispose();
    }
  });
});
