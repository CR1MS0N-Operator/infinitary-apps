/**
 * Interval cross-family reviews for long Careful tasks (INA2-76's approved
 * plan, part 1, per-part firing as the captain chose on its card): when a
 * Careful part task of a filed plan chain of three or more parts reports
 * its completed work committed, the host queues one reviewer wake itself -
 * the review starts beside the builder's next turn through the existing
 * reviewer pick, with the builder's served provider avoided - instead of
 * waking the first mate to start one. A part of a chain of fewer than three
 * parts, and any Default-rigor task, never fires one: those reports take
 * the same first-mate wake they always did.
 *
 * Each case drives a real CrewSupervisor through the crew harness with
 * stand-ins for what git and routing answer, and reads what it sorts,
 * spawns and steers.
 */
import { describe, expect, it, vi } from "vitest";
import {
  endTurn,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reviewTurn,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { gitRepo } from "../../../tests/helpers/crewHarnessGit";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { seedTask } from "../tasks/seedTask";
import { carefulUnreviewedText } from "./reportWakes";

fakeCrewTimersEachTest();

// Each adoption drives real git; the fastest run of the slowest case
// measured about two and a half seconds, so this file carries ten.
vi.setConfig({ testTimeout: 10000 });

// What the builder heard, whether it arrived as a steer in its open session
// or a new prompt: the finding lane is the same either way.
const received = (crew: ReturnType<typeof fakeCrewmate>) =>
  [...crew.promptCalls, ...vi.mocked(crew.steer).mock.calls.map(([text]) => text)].join("\n");

const REPORT =
  "Intent: the meter test passes. What changed: the test awaits the flush. Verified: pnpm test. Risk: low. Not done: nothing. The part is committed and ready for its Careful review.";
const HEAD = "9c2e4b1a7d3f5e6c8b0a1d2e3f4a5b6c7d8e9f01";

/** A filed plan chain, as start_plan records it: each part's id to the task it became. */
function fileChain(
  h: ReturnType<typeof setup>,
  planId: string,
  parts: { id: string; taskId: string }[],
): void {
  const chain = {
    parts: parts.map(({ id }) => ({ id, title: `part ${id}`, goal: `build ${id}`, needs: [] })),
    stepNeeds: {},
    rowTicks: true as const,
    filed: {
      at: 1,
      tasks: Object.fromEntries(parts.map(({ id, taskId }) => [id, taskId])),
      changes: [],
      parts: parts.map(({ id }) => ({ id, title: `part ${id}`, goal: `build ${id}`, needs: [] })),
    },
  };
  seedDelivery(h.tasks, planId, {
    requiredActionOffer: { cardId: "card-plan", offerId: "offer-plan", actions: [], chain },
  });
}

describe("the interval review of a completed plan part", () => {
  /**
   * A plan answer task, a part commissioned careful on its basis with the
   * chain filed around it, and what git answers of the part's branch.
   */
  async function partOfChain(partCount: number, rigor: "reviewed" | "standard" = "reviewed") {
    const repo = gitRepo();
    const builder = fakeCrewmate();
    const reviewer = fakeCrewmate();
    const routes: { taskId: string; avoidProvider?: string }[] = [];
    const h = setup(builder, {
      routedModel: { provider: "openai-codex", id: "gpt-5.5" },
      crewmates: [reviewer],
      onRouteDecide: (route) =>
        routes.push({ taskId: route.taskId, avoidProvider: route.avoidProvider }),
    });
    const { repo: view } = await h.repos.setup({ kind: "adopt", path: repo.dir, name: repo.name });
    h.repos.configure(view.id, { delivery: "direct-pr" });
    seedTask(h.tasks, {
      id: "plan1",
      title: "The plan",
      status: "completed",
      shape: { kind: "plan", deliverable: "answer" },
    });
    const { taskId } = await h.supervisor.intake.commission({
      title: "Build part one",
      intent: intentOf("build part one of the plan"),
      repoId: view.id,
      shape: {
        ...(rigor === "reviewed" ? { rigor_ask: "reviewed" as const } : {}),
        basis: "plan1",
      },
    });
    await tick();
    fileChain(
      h,
      "plan1",
      Array.from({ length: partCount }, (_, index) =>
        index === 0
          ? { id: "part-one", taskId }
          : { id: `part-${index + 1}`, taskId: `other-${index}` },
      ),
    );
    vi.mocked(h.workspace.taskWorkStatus).mockResolvedValue({ dirty: false, unlandedCommits: 1 });
    vi.mocked(h.workspace.branchHead).mockResolvedValue(HEAD);
    const report = async () => {
      const onReport = h.specs.at(-1)?.onReport;
      if (!onReport) throw new Error("Missing production report callback");
      await onReport(REPORT, "Committed, ready for its Careful review", {});
      await endTurn(builder, taskId);
      await tick();
      await tick();
    };
    const reviewChild = () =>
      h.tasks.graph.children(taskId).find((child) => child.shape?.kind === "review");
    const wake = () => h.ops.filter((line) => line.includes(`reported on task ${taskId}`)).at(-1);
    return {
      h,
      taskId,
      builder,
      reviewer,
      routes,
      report,
      reviewChild,
      wake,
      dispose: () => repo.dispose(),
    };
  }

  it("starts the review itself when a Careful part of a three-part chain reports committed work, routing away from the builder's provider", async () => {
    const t = await partOfChain(3);
    try {
      await t.report();
      const review = t.reviewChild();
      expect(review).toBeDefined();
      expect(t.h.tasks.get(review?.id ?? "")).toMatchObject({
        parentId: t.taskId,
        title: "Review: Build part one",
      });
      // The first mate is not asked to start what the host already started.
      expect(t.wake() ?? "").not.toContain(carefulUnreviewedText({ head: HEAD }));
      // The review routes with the builder's served provider avoided (R9).
      const routed = t.routes.find((route) => route.taskId === review?.id);
      expect(routed?.avoidProvider).toBe("openai-codex");
      // The part's timeline notes the started review, as a merge-time review start does.
      expect(
        t.h.tasks
          .timeline(t.taskId)
          .some(
            (event) =>
              event.text.includes("interval review") && event.text.includes(HEAD.slice(0, 7)),
          ),
      ).toBe(true);
      // The reviewer reads the committed version, as any review does.
      await tick();
      expect(t.reviewer.promptCalls[0] ?? "").toContain(`at head ${HEAD}`);
    } finally {
      t.dispose();
    }
  });

  it("delivers the interval review's findings through the ordinary review lanes to the builder", async () => {
    const t = await partOfChain(3);
    try {
      await t.report();
      const review = t.reviewChild();
      if (!review) throw new Error("no interval review was started");
      await reviewTurn(
        { tasks: t.h.tasks, specs: t.h.specs },
        t.reviewer,
        1,
        review.id,
        "The flush races the read.",
        {
          code: "findings",
          findings: [
            {
              id: "F1",
              severity: "error",
              file: "src/meter.ts",
              line: 12,
              text: "the flush races the read",
              action: "auto-fix",
            },
          ],
          risk: { level: "low", why: "one line moves." },
        },
      );
      await tick();
      // The verdict lands on the builder, and the auto-fix finding reaches
      // it verbatim through the durable lane, exactly as a merge-time review.
      expect(t.h.tasks.get(t.taskId)?.delivery?.reviewSha).toBe(HEAD);
      expect(received(t.builder)).toContain("the flush races the read");
    } finally {
      t.dispose();
    }
  });

  it("starts no review for a Careful part of a two-part chain: the first mate hears the ordinary wake", async () => {
    const t = await partOfChain(2);
    try {
      await t.report();
      expect(t.reviewChild()).toBeUndefined();
      expect(t.wake() ?? "").toContain(carefulUnreviewedText({ head: HEAD }));
    } finally {
      t.dispose();
    }
  });

  it("starts no review for a Default-rigor part of a three-part chain", async () => {
    const t = await partOfChain(3, "standard");
    try {
      await t.report();
      expect(t.reviewChild()).toBeUndefined();
      // Default rigor never owed a review wake either: nothing names one.
      expect(t.wake() ?? "").not.toContain(carefulUnreviewedText({ head: HEAD }));
    } finally {
      t.dispose();
    }
  });

  it("starts no second commission while the first is still being prepared", async () => {
    const t = await partOfChain(3);
    try {
      await t.report();
      const first = t.reviewChild();
      expect(first).toBeDefined();
      // A second report while the review is open fires nothing new.
      await t.report();
      expect(t.reviewChild()?.id).toBe(first?.id);
      expect(
        t.h.tasks.graph.children(t.taskId).filter((child) => child.shape?.kind === "review"),
      ).toHaveLength(1);
    } finally {
      t.dispose();
    }
  });
});
