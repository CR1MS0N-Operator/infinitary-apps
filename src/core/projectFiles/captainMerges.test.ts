/**
 * Which merges count as the captain's for a file rule's text (INF-8221's
 * approved plan, the captain's file_changes answer: "At once when you merged
 * it; one Apply click otherwise"). The receipts come from the real task
 * record: a merge the captain's click approved, one the app made under the
 * project's autonomy, and a change discarded unmerged.
 */
import { expect, it } from "vitest";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { ChangeStore } from "../storage/changeStore";
import { openInMemoryDatabase } from "../storage/db";
import type { MergeAuthorization, TaskDelivery } from "../storage/taskRecords";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { captainMergeCommits } from "./captainMerges";

const CAPTAIN_SHA = "1".repeat(40);
const AUTONOMY_SHA = "2".repeat(40);
const HEAD = "a".repeat(40);

function approval(issuer: MergeAuthorization["issuer"], number: number, sha: string) {
  return {
    version: 1,
    id: `approval-${number}`,
    generation: 1,
    issuer,
    at: 4_000,
    card: { id: `card-${number}`, offerId: "offer-1", actionId: "merge", interactionId: "click" },
    target: {
      repoId: "harbour",
      host: "github.com",
      owner: "octo",
      name: "harbour",
      prNumber: number,
      branch: `inf/task-${number}`,
      delivery: "direct-pr",
      method: "squash",
    },
    approvedHead: HEAD,
    lineage: [],
    proceedWithOpen: false,
    status: "standing",
    receipt: { head: HEAD, sha, at: 5_000 },
  } satisfies MergeAuthorization;
}

function delivery(number: number): Partial<TaskDelivery> {
  return {
    mode: "direct-pr",
    prNumber: number,
    prUrl: `https://github.com/octo/harbour/pull/${number}`,
    changeLabel: `#${number}`,
    headSha: HEAD,
    ci: "green",
    ciAt: 4_500,
  };
}

it("counts only merges the captain's click made, never the app's merge under autonomy or an unmerged change", () => {
  const db = openInMemoryDatabase();
  db.prepare(
    "INSERT INTO repos (id, path, name, added_at, setup_kind, origin, forge_kind, forge_host, delivery, autonomy, kind) VALUES ('harbour', '/fleet/harbour', 'harbour', 1, 'clone', 'https://github.com/octo/harbour.git', 'github', 'github.com', 'direct-pr', 0, 'project')",
  ).run();
  let now = 10_000;
  const tasks = new TaskService({ db, strict: true, now: () => (now += 1_000) });
  const seeded = [
    { id: "clicked", number: 11, merge: approval("captain", 11, CAPTAIN_SHA) },
    { id: "autonomous", number: 12, merge: approval("autonomy", 12, AUTONOMY_SHA) },
    { id: "discarded", number: 13 },
  ];
  for (const one of seeded) {
    seedTask(tasks, {
      id: one.id,
      title: `Change ${one.number}`,
      status: "idle",
      repoId: "harbour",
      branch: `inf/task-${one.number}`,
    });
    seedDelivery(tasks, one.id, {
      ...delivery(one.number),
      ...(one.merge ? { mergeAuthorization: one.merge } : {}),
    });
  }
  tasks.close("discarded", { status: "dropped", reason: "discarded", actor: "captain" });
  const changes = new ChangeStore(db).list();
  expect(changes.map((change) => change.receipt?.outcome ?? null).sort()).toEqual([
    "discarded",
    "merged",
    "merged",
  ]);
  expect(captainMergeCommits(changes, "harbour")).toEqual([CAPTAIN_SHA]);
  expect(captainMergeCommits(changes, "lighthouse")).toEqual([]);
});
