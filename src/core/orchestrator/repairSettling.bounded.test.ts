import { describe, expect, it } from "vitest";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { openInMemoryDatabase } from "../storage/db";
import type { MergeAuthorization } from "../storage/taskRecordTypes";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";
import { ASSESSMENT_BOUND_MS, standingAuthorization } from "./mergeAuthorization";
import { Reviews, type ReviewsHost } from "./reviews";

/**
 * The rule (docs/delivery-rigor.md, "An undecided repair"): a repair its
 * crewmate declared unknown on Careful work is decided only by the reader
 * recorded for it, answering at that exact version, and within the bounds
 * it always reaches a verdict or a started separate assessment - whatever
 * the order in which reviews claim it, report, close and outlive the bound.
 *
 * A bounded check: every order of up to three events below, followed by the
 * bound passing and two reads of the kept merge, drives the host's own
 * `Reviews` - `claimRepair`, the typed review's `settleRepairByReview` and
 * `assessRepair` - over a real task record. What each event may change is
 * worked out from the rule, never from the code's own reading.
 */

const REPAIRED = "4e2b9c1d7a6f5e3b2c1d0e9f8a7b6c5d4e3f2a1b";
const OLDER = "9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b";
const NONE = "impact: none\nThe repair replays the approved commit on the newer base.";
const SILENT = "The code reads well; no findings.";

type Event =
  | { kind: "claim"; review: "a" | "b" }
  | { kind: "report"; review: "a" | "b"; head: string; words: string }
  | { kind: "close"; review: "a" }
  | { kind: "read" }
  | { kind: "bound" };

const EVENTS: Record<string, Event> = {
  "claim a": { kind: "claim", review: "a" },
  "claim b": { kind: "claim", review: "b" },
  "a reports none": { kind: "report", review: "a", head: REPAIRED, words: NONE },
  "a reports no line": { kind: "report", review: "a", head: REPAIRED, words: SILENT },
  "b reports none": { kind: "report", review: "b", head: REPAIRED, words: NONE },
  "a reports none on an older version": { kind: "report", review: "a", head: OLDER, words: NONE },
  "a closes": { kind: "close", review: "a" },
  read: { kind: "read" },
  "bound passes": { kind: "bound" },
};
const NAMES = Object.keys(EVENTS);
const DEPTH = 3;
const TAIL = ["bound passes", "read", "read"];

function orders(depth: number): string[][] {
  if (depth === 0) return [[]];
  const shorter = orders(depth - 1);
  return [
    ...shorter
      .filter((order) => order.length === depth - 1)
      .flatMap((order) => NAMES.map((name) => [...order, name])),
    ...shorter,
  ];
}

function authorization(): MergeAuthorization {
  return {
    version: 1,
    id: "approval",
    generation: 1,
    issuer: "captain",
    at: 0,
    card: { id: "merge-card", offerId: "offer-1", actionId: "merge" },
    target: {
      repoId: "r1",
      host: "github.com",
      owner: "example",
      name: "meter",
      branch: "inf/meter",
      delivery: "direct-pr",
      method: "squash",
    },
    approvedHead: "1".repeat(40),
    proceedWithOpen: false,
    status: "standing",
    lineage: [],
    undecided: {
      fromHead: "1".repeat(40),
      toHead: REPAIRED,
      newBase: "2".repeat(40),
      impact: "unknown",
      changedPaths: [],
      evidence: "rebuilt on the newer base",
      validation: "the unit tests",
      generation: 1,
      at: 0,
    },
  };
}

let now = 0;
const tasks = new TaskService({ db: openInMemoryDatabase(), now: () => now, strict: true });
const options = { tasks, repos: { get: () => undefined } } as unknown as CrewSupervisorOptions;
const host = {
  now: () => now,
  settling: {
    kept: { runMergeAuthorization: async () => {} },
    approvals: { promoteQueued: () => {} },
    closing: {
      closeTask: async (taskId: string) =>
        tasks.close(taskId, { status: "dropped", reason: "superseded", actor: "host" }),
    },
  },
  notifyOp: () => {},
  steer: async () => {},
  startTask: async () => {},
  reviewBuilderOf: () => undefined,
} as unknown as ReviewsHost;
const outcomes = { accepted: 0, separate: 0, ended: 0 };
let cases = 0;

describe("an undecided repair on Careful work, settled by its review or a separate assessment", () => {
  // One test per first event, so each stays within the unit budget.
  it.each(NAMES)(
    "is decided only by its recorded reader at that version and always reaches a verdict or a separate assessment, in every bounded order starting with %s",
    async (first) => {
      const wrong: string[] = [];
      const all = orders(DEPTH - 1).map((rest) => [first, ...rest]);
      for (const order of all) {
        cases++;
        now = 0;
        const id = `b${cases}`;
        seedTask(tasks, { id, title: "Fix the meter", status: "running" });
        tasks.updateFields(id, { policies: { rigor: "reviewed" } }, "firstmate");
        const review = { a: `${id}-a`, b: `${id}-b` };
        for (const reviewer of Object.values(review))
          seedTask(tasks, { id: reviewer, title: "Review", status: "running", parentId: id });
        seedDelivery(tasks, id, { mergeAuthorization: authorization() });
        const reviews = new Reviews(options, host);
        const record = () => tasks.get(id)?.delivery?.mergeAuthorization;
        const fail = (step: number, why: string) =>
          wrong.push(
            `[${[...order, ...TAIL].map((name, at) => (at === step ? `*${name}*` : name)).join(", ")}]: ${why}`,
          );
        for (const [step, name] of [...order, ...TAIL].entries()) {
          const event = EVENTS[name];
          if (!event) throw new Error(`no event ${name}`);
          const before = record();
          const reader = standingAuthorization(tasks.get(id)?.delivery)?.undecided?.assessment;
          if (event.kind === "claim") reviews.claimRepair(id, review[event.review], REPAIRED);
          if (event.kind === "report")
            reviews.settleRepairByReview(id, review[event.review], event.head, event.words);
          if (event.kind === "close")
            tasks.close(review[event.review], {
              status: "done",
              reason: "answered",
              actor: "host",
            });
          if (event.kind === "bound") now += ASSESSMENT_BOUND_MS + 1;
          if (event.kind === "read") reviews.assessRepair(id);
          await new Promise((resolve) => setImmediate(resolve));
          const after = record();
          const decided = before?.status === "standing" && before.undecided && !after?.undecided;
          // Decided only by the recorded reader, answering at the repaired version.
          if (decided) {
            const byReader =
              event.kind === "report" &&
              reader?.review === true &&
              reader.taskId === review[event.review] &&
              event.head === REPAIRED;
            const separateEnded = event.kind === "read" && reader !== undefined && !reader.review;
            if (!byReader && !separateEnded)
              fail(
                step,
                `decided by ${JSON.stringify(after?.lineage.at(-1)?.assessment ?? after?.undecided?.assessment ?? after?.reason)}`,
              );
            if (byReader && !(after?.status === "standing" && after.lineage.length === 1))
              fail(step, `the reader's none did not keep the approval: ${after?.status}`);
          }
          // A report from anyone but the recorded review, or at another version, changes nothing.
          if (
            event.kind === "report" &&
            !(
              reader?.review &&
              !reader.verdict &&
              reader.taskId === review[event.review] &&
              event.head === REPAIRED
            ) &&
            JSON.stringify(before) !== JSON.stringify(after)
          )
            fail(step, "a report the repair did not wait on changed it");
          const open = standingAuthorization(tasks.get(id)?.delivery)?.undecided;
          const holder = open?.assessment;
          // A review's own answer never leaves the repair waiting on it.
          if (holder?.review && holder.verdict)
            fail(step, "a review's answer left the repair undecided");
          // At every read, nothing waits past its bound or on a closed review.
          if (event.kind === "read" && open) {
            const reviewTask = holder?.review ? tasks.get(holder.taskId) : undefined;
            if (
              holder?.review &&
              (now - holder.at > ASSESSMENT_BOUND_MS ||
                !reviewTask ||
                TaskService.isClosed(reviewTask))
            )
              fail(step, `still waiting on review ${holder.taskId}`);
            if (!holder && now - open.at > ASSESSMENT_BOUND_MS)
              fail(step, "no reader past the bound");
          }
        }
        // Once the bound passed and the kept merge read twice: a verdict, or a separate assessment.
        const last = record();
        const settled =
          last?.status !== "standing" ||
          !last.undecided ||
          (last.undecided.assessment !== undefined && !last.undecided.assessment.review);
        if (last?.status !== "standing") outcomes.ended++;
        else if (!last.undecided) outcomes.accepted++;
        else if (settled) {
          const started = tasks.get(last.undecided.assessment?.taskId ?? "");
          if (started?.parentId === id) outcomes.separate++;
          else
            fail(order.length + TAIL.length, "the separate assessment was recorded but never made");
        }
        if (!settled)
          fail(
            order.length + TAIL.length,
            `left waiting: ${JSON.stringify(last.undecided?.assessment)}`,
          );
      }
      expect(wrong.slice(0, 5)).toEqual([]);
    },
  );

  it("swept every order and reached every end the rule allows", () => {
    expect(cases).toBe(orders(DEPTH).filter((order) => order.length > 0).length);
    // The review's none, a separate assessment and an ended approval each happen.
    expect(Object.values(outcomes).every((count) => count > 0)).toBe(true);
  });
});
