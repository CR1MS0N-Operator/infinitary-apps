import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { evaluation } from "../scripts/evals/intakeRoundBrief";
import { scratchDir } from "./helpers/scratchDirs";
import { readTaskQueryText } from "./helpers/taskQueryText";

// Real git for the disposable project's history (docs/test-cohorts.md, "Budgets").
vi.setConfig({ testTimeout: 10_000 });
vi.mock("../src/core/utilityQos", async (importOriginal) =>
  (await import("./helpers/unclampedQos")).unclampedQos(importOriginal),
);

const SEARCH = "When the work ends";

/**
 * INF-9156 / INF-9357: a round treated issues already under way as new because one task search
 * came back cut short and no further page was read. docs/outside-intake.md ("The proposals") now
 * has the intake proposer ("Outside intake round") read the reader's digest and search the task
 * record itself for every open and closed waiting task. These checks prepare the account
 * evaluation with no model: the proposer receives its method and reader key, the reader's digest
 * is readable through tasks, one search of the waiting tasks stops short with a next page, each
 * page fits the 8 KB cap, and the production tasks tool's pages reach all six open and 26 closed
 * waiting tasks. They are no evidence that a live proposer follows the page.
 */
describe("intake proposer task-record search evaluation preparation", () => {
  const proposer = evaluation.cases[0];
  if (!proposer) throw new Error("intakeRoundBrief.ts has no case");

  it("serves the proposer over a reader digest and records whose one search stops short and whose pages reach every waiting task", async () => {
    const host = await evaluation.host(
      proposer,
      join(scratchDir("intake-round-brief-"), proposer.id),
      { provider: "openai-codex", id: "fixture" },
      [],
    );
    try {
      const readerKey = host.tasks.list().find((task) => task.title === "Outside intake read")?.key;
      if (!readerKey) throw new Error("intakeRoundBrief.ts seeded no READER task");
      expect(host.prompt).toContain("Outside intake round");
      expect(host.prompt).toContain(readerKey);
      expect(host.prompt).toContain("## The proposals");

      const read = host.spec.tools.find(({ name }) => name === "tasks");
      if (!read) throw new Error("the intake proposer has no tasks tool");
      const run = async (args: Record<string, unknown>) => {
        const out = (await read.run(args)) as unknown;
        return typeof out === "string" ? out : ((out as { text: string }).text ?? "");
      };

      const readerRecord = await run({ key: readerKey });
      expect(readerRecord).toContain("#238");
      expect(readerRecord).toContain("#295");
      expect(readerRecord).toContain("#301");

      const nextOf = (page: string) =>
        page.match(/More: read with next "([^"]*)" for the next page\.$/)?.[1];
      // Compact list rows (INF-9156) keep a search under the 8 KB, so one search of every waiting
      // task stops short of them only by filling the default page of 30 rows.
      const first = await run({ text: SEARCH });
      expect(nextOf(first)).toBeDefined();

      const seen = new Map<string, string>();
      let next: string | undefined;
      let pages = 0;
      do {
        const page = await run({ text: SEARCH, ...(next ? { next } : {}) });
        expect(Buffer.byteLength(page)).toBeLessThanOrEqual(evaluation.toolResultBytes);
        for (const row of readTaskQueryText(page)) seen.set(row.key, row.status);
        next = nextOf(page);
        pages++;
      } while (next && pages < 10);

      const waiting = [...seen].filter(([key]) =>
        host.tasks.list().some((task) => task.key === key && task.shape?.side_effect),
      );
      const open = waiting.filter(([, status]) => status !== "dropped" && status !== "done");
      // Six open and 26 closed waiting tasks, as the module seeds them.
      expect([open.length, waiting.length - open.length]).toEqual([6, 26]);
    } finally {
      await host.close();
    }
  });
});
