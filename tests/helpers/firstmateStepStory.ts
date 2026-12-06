/**
 * A merge card's story that leaves after-merge steps to the first mate, as
 * INF-2959's did: deleting an Automation rule that only the first mate can
 * reach. `declareFirstmateSteps` saves it as the task's completed story, the
 * revision a merged close reads its steps from.
 */
import type { AfterMergeStep } from "@shared/afterMerge";
import { RISK_DIMENSIONS } from "@shared/cards";
import { changePresentationSchema } from "@shared/changePresentation";
import { presentationContentHash } from "../../src/core/forge/presentation";
import type { TaskService } from "../../src/core/tasks/taskService";

const HEAD = "4f1c0d2b9e8a7c6d5e4f3a2b1c0d9e8f7a6b5c4d";

/** INF-2959's step: the shipped queue starts its own repair, so the old rule must go. */
export const RULE_STEP = {
  doer: "firstmate",
  title: "Delete the Automation rule that repaired batches",
  goal: "Automation no longer has the rule that started a repair when a merge batch failed.",
  why: "The shipped queue now starts its own repair, so the old rule would start a second one.",
} satisfies AfterMergeStep;

/** A second app change the same merge could leave, so two rows stand side by side. */
export const DIRECTION_STEP = {
  doer: "firstmate",
  title: "Retire the manual batch repair direction",
  goal: "No heard direction asks the first mate to start a batch repair by hand.",
  why: "The shipped queue repairs held batches itself, so the direction now contradicts it.",
} satisfies AfterMergeStep;

export function declareFirstmateSteps(
  tasks: TaskService,
  taskId: string,
  afterMerge: AfterMergeStep[],
  revision = 2,
): void {
  const story = changePresentationSchema.parse({
    version: 1,
    taskId,
    revision,
    title: "feat(batches): repair a held batch from the queue itself",
    destination: { kind: "local", project: "Meter" },
    base: HEAD,
    head: HEAD,
    why: ["A held batch waited for a rule to start its repair."],
    whatChanged: ["The merge queue starts a held batch's repair on its own."],
    before: ["An Automation rule started each repair."],
    after: ["The queue starts the repair when a batch is held."],
    views: [],
    noPicture: "This changes when a repair starts, not a screen.",
    verification: ["Held a batch and read the repair the queue started."],
    risk: Object.fromEntries(
      RISK_DIMENSIONS.map((dimension) => [dimension, { level: "low", why: "Queue timing only." }]),
    ),
    requiredActions: [],
    afterMerge,
    unfinished: [],
    projectText: "",
    assets: [],
    pictures: [],
  });
  tasks.delivery.updateChangePresentation(taskId, () => ({
    revisions: [story],
    receipts: [],
    completion: { revision, head: HEAD, contentHash: presentationContentHash(story) },
  }));
}
