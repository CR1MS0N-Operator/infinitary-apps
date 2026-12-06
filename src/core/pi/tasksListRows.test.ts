import { describe, expect, it } from "vitest";
import { openInMemoryDatabase } from "../storage/db";
import { queryTasks } from "../tasks/taskQuery";
import { TaskService } from "../tasks/taskService";
import { seedProject } from "../workspace/seedProject";
import { createTasksQueryTool } from "./taskTools";

/**
 * INF-9156: the first mate built an outside-intake round's list of waiting
 * tasks from a `text` search whose 15 rows came to about 36 KB; its runtime
 * kept about 9.8 KB of a tool answer, from its start and end, and the waiting
 * tasks in the cut middle were missed. A list row is now compact, and
 * `side_effect` reaches the waiting tasks without matching long round goals.
 */
const ANTIGRAVITY_KEPT_CHARACTERS = 9_800;

function setup() {
  const db = openInMemoryDatabase();
  seedProject(db, {
    id: "infinitary",
    name: "infinitary",
    path: "/fleet/infinitary",
    delivery: "queue-pr",
    addedAt: 1,
  });
  const tasks = new TaskService({
    db,
    repos: { get: (id) => (id === "infinitary" ? { delivery: "queue-pr" as const } : undefined) },
    now: () => 1_000,
  });
  // Shaped as the record holds an issue's build and its waiting task.
  const waiting = (issue: number) => {
    const build = tasks.create({
      id: `build-${issue}`,
      title: `Build the fix for issue #${issue}`,
      goal: `Fix what https://github.com/infinitary-labs/infinitary-apps/issues/${issue} reports.`,
      prompt: "p",
      repoId: "infinitary",
      startPolicy: "on-request",
    });
    return tasks.create({
      id: `reply-${issue}`,
      title: `Reply and close issue #${issue} when shipped`,
      goal: `Reply to and close https://github.com/infinitary-labs/infinitary-apps/issues/${issue} as docs/outside-intake.md, "When the work ends", says once its fix ships in a tagged release.`,
      prompt: "p",
      repoId: "infinitary",
      startPolicy: "on-request",
      blockedBy: [build.id],
      shape: {
        kind: "implement",
        side_effect: true,
        side_effect_moment: "tag",
        side_effect_tag: "^v[0-9]",
      },
    });
  };
  const tool = createTasksQueryTool((input) => queryTasks(tasks, input, () => "infinitary"));
  return { db, tasks, waiting, tool };
}

describe("the tasks tool's list of waiting tasks (INF-9156)", () => {
  it("lists every waiting task and nothing else with side_effect true", async () => {
    const { db, tasks, waiting, tool } = setup();
    try {
      const replies = [238, 249, 269].map(waiting);
      // A round's goal quotes the same section the waiting tasks name.
      tasks.create({
        id: "round",
        title: "Outside intake round",
        goal: 'Draft replies; an issue with a waiting task is answered as docs/outside-intake.md, "When the work ends", says.',
        prompt: "p",
        repoId: "infinitary",
      });
      const keys = (text: string) => [...text.matchAll(/"key": "([^"]+)"/g)].map((m) => m[1]);
      const only = (await tool.run({ status: "open", side_effect: true })).text;
      expect(only).toContain("3 of 3 matching tasks:");
      expect(keys(only).sort()).toEqual(replies.map((reply) => reply.key).sort());
      const none = (await tool.run({ text: "When the work ends", side_effect: false })).text;
      expect(keys(none)).toEqual([tasks.get("round")!.key]);
    } finally {
      db.close();
    }
  });

  it("answers 30 waiting tasks in compact rows that fit what the runtime keeps", async () => {
    const { db, tasks, waiting, tool } = setup();
    try {
      const replies = Array.from({ length: 30 }, (_, at) => waiting(200 + at));
      const text = (await tool.run({ status: "open", side_effect: true, limit: 30 })).text;
      expect(text.length).toBeLessThan(ANTIGRAVITY_KEPT_CHARACTERS);
      const rows = JSON.parse(text.slice(text.indexOf("\n[") + 1)) as Record<string, unknown>[];
      expect(rows).toHaveLength(30);
      const reply = replies[0]!;
      expect(rows.find((row) => row.key === reply.key)).toEqual({
        key: reply.key,
        status: "open",
        title: "Reply and close issue #200 when shipped",
        waiting: queryTasks(tasks, { key: reply.id }).rows[0]?.waiting,
      });
      expect(rows.find((row) => row.key === reply.key)?.waiting).toContain(
        tasks.get("build-200")!.key,
      );
    } finally {
      db.close();
    }
  });
});
