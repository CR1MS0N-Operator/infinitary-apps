import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { ChangePresentationDraft } from "@shared/changePresentation";
import { RISK_DIMENSIONS, type RiskDeclaration } from "@shared/risk";
import { FORMAL_VERIFICATION_STORY_PART } from "@shared/runbooks";
import { afterEach, describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { stageChangePresentation } from "../pi/changePresentation";
import { openDatabase } from "../storage/db";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { ChangePresentations } from "./changePresentations";

/**
 * INF-8227's approved plan: a task served the formal-verification runbook's
 * crew section, which asks every story to say what formal verification
 * found, has a story without that part refused, naming both ways to give it.
 * A task that was never served the section, such as one opened before the
 * runbook was on, is never refused.
 */
const HEAD = "5ca2d466ee21f9733827383f23df81f3874e0d10";
const TASK = "ab12cd34";
const LOCAL = { kind: "local", project: "repo-meterlab" } as const;
const closes: (() => void)[] = [];
afterEach(() => {
  for (const close of closes.splice(0)) close();
});

async function arrange(served: string[] | undefined) {
  const root = scratchDir("infinitary-story-formal-");
  const media = join(root, "cards");
  const worktree = join(root, "work");
  const evidence = join(root, "evidence");
  for (const dir of [media, worktree, evidence]) mkdirSync(dir);
  const db = openDatabase(join(root, "data"));
  closes.push(() => db.close());
  const tasks = new TaskService({ db, strict: true });
  seedTask(tasks, {
    id: TASK,
    title: "Load saved readings whole",
    prompt: "A saved meter reading loses its unit",
    branch: `fm/task-${TASK}`,
    worktreeDir: worktree,
    repoDir: worktree,
    status: "idle",
  });
  if (served) tasks.delivery.recordChangeEvidence(TASK, { servedStoryParts: served });
  const draft: ChangePresentationDraft = {
    title: "fix: saved meter readings load back whole",
    base: HEAD,
    head: HEAD,
    publishable: true,
    why: ["A saved meter reading came back without its unit."],
    whatChanged: ["A saved reading loads back whole."],
    before: ["A reading saved in liters loaded back as a bare number."],
    after: ["It loads back in liters."],
    views: [],
    noPicture: "Nothing on screen changed: a reading loads back whole.",
    checked: [{ check: "Meter unit tests", result: "12 of 12 passed three runs in a row." }],
    verification: ["Ran the meter's unit tests three times."],
    risk: Object.fromEntries(
      RISK_DIMENSIONS.map((dimension) => [dimension, { level: "low", why: "Storage only" }]),
    ) as RiskDeclaration,
    requiredActions: [],
    unfinished: [],
  };
  const service = new ChangePresentations({ tasks, mediaDir: () => media, head: async () => HEAD });
  const prepare = async (story: ChangePresentationDraft) =>
    service.prepare(
      TASK,
      await stageChangePresentation(story, {
        taskId: TASK,
        worktree,
        dir: media,
        evidenceDir: evidence,
      }),
      LOCAL,
    );
  return { draft, prepare, tasks };
}

describe("a story on a task served the formal verification guidance", () => {
  it("is refused without the part, naming rules and noRule, and saved with either", async () => {
    const at = await arrange([FORMAL_VERIFICATION_STORY_PART]);
    await expect(at.prepare(at.draft)).rejects.toThrow(
      /Give formalVerification with rules .* or with noRule, one line on why/,
    );
    expect(at.tasks.delivery.changePresentation(TASK)).toBeUndefined();
    await expect(
      at.prepare({ ...at.draft, formalVerification: { noRule: "It renames a label." } }),
    ).resolves.toBe(1);
  });

  it("is saved without the part on a task never served the guidance", async () => {
    for (const served of [undefined, []]) {
      const at = await arrange(served);
      await expect(at.prepare(at.draft)).resolves.toBe(1);
    }
  });
});
