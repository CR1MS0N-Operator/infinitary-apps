import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ChangePresentationDraft } from "@shared/changePresentation";
import { RISK_DIMENSIONS, type RiskDeclaration } from "@shared/risk";
import { afterEach, describe, expect, it } from "vitest";
import { screenReaderLookup } from "../../../tests/helpers/cardSectionRunbook";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { presentationCardBody, presentationMarkdown } from "../forge/presentation";
import { stageChangePresentation } from "../pi/changePresentation";
import { openDatabase } from "../storage/db";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { ChangePresentations } from "./changePresentations";

/**
 * INF-8259's approved plan: a story's sections, declared by a runbook or
 * written by the crewmate, are checked and filled when the story is saved.
 * Data that fails its schema is refused, naming the path; a section a
 * runbook asks for is refused missing only on a task the ask was served to.
 */
const HEAD = "5ca2d466ee21f9733827383f23df81f3874e0d10";
const TASK = "ab12cd34";
const LOCAL = { kind: "local", project: "repo-meterlab" } as const;
const closes: (() => void)[] = [];
afterEach(() => {
  for (const close of closes.splice(0)) close();
});

function arrange(served: string[][] | undefined) {
  const root = scratchDir("infinitary-story-sections-");
  const media = join(root, "cards");
  const worktree = join(root, "work");
  const evidence = join(root, "evidence");
  const bodies = join(root, "card-bodies");
  for (const dir of [media, worktree, evidence, bodies]) mkdirSync(dir);
  const db = openDatabase(join(root, "data"));
  closes.push(() => db.close());
  const tasks = new TaskService({ db, strict: true });
  seedTask(tasks, {
    id: TASK,
    title: "Name the sign in button",
    prompt: "The screen reader reads the sign in button as button",
    branch: `fm/task-${TASK}`,
    worktreeDir: worktree,
    repoDir: worktree,
    status: "idle",
  });
  if (served) tasks.delivery.recordChangeEvidence(TASK, { servedSectionAsks: served });
  const draft: ChangePresentationDraft = {
    title: "fix: name the sign in button",
    base: HEAD,
    head: HEAD,
    publishable: true,
    why: ["A screen reader read the sign in button only as button."],
    whatChanged: ["The sign in button has a name a screen reader reads."],
    before: ["The screen reader said button."],
    after: ["It says Sign in, button."],
    views: [],
    noPicture: "Nothing on screen changed: only what a screen reader says.",
    checked: [{ check: "Sign in unit tests", result: "8 of 8 passed three runs in a row." }],
    verification: ["Ran the sign in unit tests three times."],
    risk: Object.fromEntries(
      RISK_DIMENSIONS.map((dimension) => [dimension, { level: "low", why: "One label" }]),
    ) as RiskDeclaration,
    requiredActions: [],
    unfinished: [],
  };
  const lookup = screenReaderLookup();
  const service = new ChangePresentations({
    tasks,
    mediaDir: () => media,
    head: async () => HEAD,
    cardSection: (_taskId, id) => lookup(id),
  });
  const prepare = async (story: ChangePresentationDraft) =>
    service.prepare(
      TASK,
      await stageChangePresentation(
        story,
        { taskId: TASK, worktree, dir: media, evidenceDir: evidence },
        bodies,
      ),
      LOCAL,
    );
  return { draft, prepare, tasks, bodies };
}

const READ_ALOUD = {
  id: "screen-reader",
  data: { pages: [{ page: "Sign in", result: "passed", note: "Reads Sign in, button" }] },
};

describe("a story's sections when it is saved", () => {
  it("refuses a story missing an asked section on a task served the ask, and saves it with the section", async () => {
    const at = arrange([["screen-reader"]]);
    await expect(at.prepare(at.draft)).rejects.toThrow(
      "asks every story for the card section Screen reader (id screen-reader, its data matching sections/pages.schema.json in its runbook's folder)",
    );
    expect(at.tasks.delivery.changePresentation(TASK)).toBeUndefined();
    await expect(at.prepare({ ...at.draft, sections: [READ_ALOUD] })).resolves.toBe(1);
    const saved = at.tasks.delivery.changePresentation(TASK)?.revisions[0];
    expect(saved?.cardSections?.[0]).toMatchObject({ id: "screen-reader", title: "Screen reader" });
    expect(saved && presentationCardBody(saved)).toContain(
      "<li>Sign in: passed. Reads Sign in, button</li>",
    );
  });

  it("saves a story without the section on a task never served the ask", async () => {
    for (const served of [undefined, []]) {
      const at = arrange(served);
      await expect(at.prepare(at.draft)).resolves.toBe(1);
    }
  });

  it("refuses data that fails its schema, naming the path and saving nothing", async () => {
    const at = arrange(undefined);
    await expect(
      at.prepare({
        ...at.draft,
        sections: [
          { id: "screen-reader", data: { pages: [{ page: "Sign in", result: "maybe" }] } },
        ],
      }),
    ).rejects.toThrow(
      'Refused: the Screen reader section\'s data does not match sections/pages.schema.json: pages[0].result is "maybe"; use one of: "passed", "failed".',
    );
    expect(at.tasks.delivery.changePresentation(TASK)).toBeUndefined();
  });

  it("refuses a section that is neither a declared one nor the crewmate's own", async () => {
    const at = arrange(undefined);
    await expect(
      at.prepare({
        ...at.draft,
        sections: [{ ...READ_ALOUD, title: "Screen reader" } as never],
      }),
    ).rejects.toThrow(
      "A section is {id, data} or your own {title, place, order?, body, text}, never both; this one gives id, data, title.",
    );
    await expect(
      at.prepare({ ...at.draft, sections: [{ id: "screen-reader" } as never] }),
    ).rejects.toThrow("A declared section gives both id and data.");
    expect(at.tasks.delivery.changePresentation(TASK)).toBeUndefined();
  });

  it("draws the crewmate's own section at its place on the card and as text in the pull request", async () => {
    const at = arrange(undefined);
    const body = join(at.bodies, "load-test.html");
    writeFileSync(body, "<p>Held 200 sign ins a second for ten minutes.</p>");
    await expect(
      at.prepare({
        ...at.draft,
        sections: [
          {
            title: "Load test",
            place: "how-it-was-checked",
            order: 10,
            body,
            text: ["Held 200 sign ins a second for 10 minutes."],
          },
        ],
      }),
    ).resolves.toBe(1);
    const saved = at.tasks.delivery.changePresentation(TASK)?.revisions[0];
    if (!saved) throw new Error("no saved story");
    const card = presentationCardBody(saved);
    const fold = card.slice(card.indexOf("<summary>How it was checked"));
    expect(fold.indexOf("Held 200 sign ins a second for ten minutes.")).toBeLessThan(
      fold.indexOf("Ran the sign in unit tests three times."),
    );
    // Where the project lives, the same story carries the section in its description.
    const hosted = {
      ...saved,
      destination: {
        host: "github.com",
        projectId: 1,
        fullName: "example-studio/sign-in",
        visibility: "public" as const,
      },
    };
    expect(presentationMarkdown(hosted, new Map(), "passed")).toContain(
      "**Load test**\n\nHeld 200 sign ins a second for 10 minutes\\.\n\nRan the sign in unit tests three times\\.",
    );
  });
});
