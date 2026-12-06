import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BatchRecord } from "@shared/batches";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { readingBatchBases } from "../batches/line";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { readChangeReading } from "../workspace/changeReading";
import { carryPassedReview, reviewCoversHead, taskChangeReader } from "./reviewCarry";

// This file chains real git and is not about the utility-QoS clamp (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Each case chains real git: 1.7 s at the fastest, and the bounded check 5.6 s (docs/test-cohorts.md).
vi.setConfig({ testTimeout: 10_000 });

// INF-8988's approved part 1 (the captain's ask: are re-reviews after a
// rebuild helpful or wasteful, and make them efficient): a passed review
// carries across a rebuild whose own lines, with one line of context and
// generated files left out, equal the reviewed version's, measured from the
// batch or practice version it was rebuilt on. INF-8739 was rebuilt on
// three batch versions with the same lines (851b0f979c134e50 each) and then
// on one whose neighbors moved (566945c46704a751), which still owes a review.

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    },
  }).trim();

const TASK = "carry";
const QUEUE = [
  "export function nextInLine(line: string[]): string | undefined {",
  "  const waiting = line.filter(Boolean);",
  "  if (waiting.length === 0) return undefined;",
  "  const first = waiting[0];",
  "  return first;",
  "}",
  "",
  "export function lineLength(line: string[]): number {",
  "  return line.filter(Boolean).length;",
  "}",
  "",
].join("\n");
const MESSAGES = [
  "{",
  '  "queueEmpty": "Nothing waits.",',
  '  "queueOne": "One change waits.",',
  '  "queueMany": "{count} changes wait.",',
  '  "queueHeld": "The batch is held."',
  "}",
  "",
].join("\n");
const PHONE = '"queueEmpty" = "Nothing waits.";\n"queueOne" = "One change waits.";\n';

let repo: string;

/** Writes `files` and commits them on the branch checked out. */
function commit(files: Record<string, string>, subject: string): string {
  for (const [name, text] of Object.entries(files)) writeFileSync(join(repo, name), text);
  git(repo, "add", ".");
  git(repo, "commit", "-q", "-m", subject);
  return git(repo, "rev-parse", "HEAD");
}

const edit = (text: string, from: string, to: string) => {
  if (!text.includes(from)) throw new Error(`the fixture holds ${from}`);
  return text.replace(from, to);
};

type Edit = [file: string, from: string, to: string];

/** The task's own change: a source edit, its catalog line and the phone file generated from it. */
const OWN: Edit[] = [
  ["queue.ts", "  const first = waiting[0];", "  const first = waiting.at(0);"],
  ["messages.json", '"One change waits."', '"One change waits in line."'],
  ["Localizable.strings", '"One change waits."', '"One change waits in line."'],
];

/** Applies `edits` to the files as the branch checked out holds them. */
function apply(edits: readonly Edit[]): Record<string, string> {
  const files: Record<string, string> = {};
  for (const [file, from, to] of edits)
    files[file] = edit(files[file] ?? readFileSync(join(repo, file), "utf8"), from, to);
  return files;
}

/** A batch version: `main` plus another task's change, on a branch of its own. */
function batchWith(name: string, edits: readonly Edit[]): string {
  git(repo, "checkout", "-q", "-b", name, "main");
  return commit(apply(edits), `feat: ${name}`);
}

/** The task's change rebuilt on `on`, as its crewmate does when told to: the same edits on that version. */
function rebuildOn(on: string, name: string, edits: readonly Edit[] = OWN): string {
  git(repo, "checkout", "-q", "-b", name, on);
  return commit(apply(edits), "feat(queue): name the waiting change");
}

beforeEach(() => {
  repo = scratchDir("review-carry-rebuild-");
  git(repo, "init", "-q", "-b", "main");
  writeFileSync(join(repo, ".gitattributes"), "Localizable.strings linguist-generated\n");
  commit(
    { "queue.ts": QUEUE, "messages.json": MESSAGES, "Localizable.strings": PHONE },
    "chore: start",
  );
});

/** A task whose review passed at `reviewed`, with the reading taken from `bases` as the review does. */
async function passedAt(reviewed: string, bases: readonly string[]): Promise<TaskService> {
  const tasks = new TaskService({ db: freshDatabase(), strict: true });
  seedTask(tasks, { id: TASK, title: "Name the waiting change", status: "idle", repoDir: repo });
  seedDelivery(tasks, TASK, {
    reviewVerdict: "pass",
    reviewSha: reviewed,
    reviewChange: (await readChangeReading(repo, reviewed, { batchBases: bases })) ?? undefined,
  });
  return tasks;
}

async function carries(tasks: TaskService, head: string, bases: readonly string[]) {
  const record = tasks.get(TASK);
  if (!record) throw new Error("the task is seeded");
  const covered = await carryPassedReview({
    tasks,
    taskId: TASK,
    record,
    repoDir: repo,
    head,
    read: (dir, sha) => readChangeReading(dir, sha, { batchBases: bases }),
  });
  expect(reviewCoversHead(tasks.get(TASK)?.delivery, head)).toBe(covered);
  return covered;
}

describe("a passed review across a batch rebuild (INF-8988)", () => {
  const otherTask: Edit = ["queue.ts", "number {", "number /* every waiting change */ {"];
  const farCatalogLine: Edit = [
    "messages.json",
    '"The batch is held."',
    '"The batch waits for a fix."',
  ];
  const nextCatalogLine: Edit = ["messages.json", '"Nothing waits."', '"Nothing waits yet."'];

  it("carries to rebuilds with the same lines and not to one whose neighbor moved", async () => {
    // INF-8739's shape: reviewed on one batch, rebuilt on two more, then on one that edits next to it.
    const first = batchWith("batch-1", [otherTask]);
    const reviewed = rebuildOn(first, "v1");
    const second = batchWith("batch-2", [farCatalogLine]);
    const sameOnSecond = rebuildOn(second, "v2");
    const third = batchWith("batch-3", [
      [
        "queue.ts",
        "export function nextInLine",
        "// The line of approved changes.\nexport function nextInLine",
      ],
    ]);
    const sameOnThird = rebuildOn(third, "v3");
    const fourth = batchWith("batch-4", [
      [
        "queue.ts",
        "  if (waiting.length === 0) return undefined;",
        "  if (!waiting.length) return;",
      ],
    ]);
    const neighborMoved = rebuildOn(fourth, "v4");
    const bases = [first, second, third, fourth];

    const tasks = await passedAt(reviewed, bases);
    expect(await carries(tasks, sameOnSecond, bases)).toBe(true);
    expect(await carries(tasks, sameOnThird, bases)).toBe(true);
    expect(await carries(tasks, neighborMoved, bases)).toBe(false);
  });

  it("reads the batch's other change as the task's own when no batch base is given", async () => {
    const first = batchWith("batch-1", [otherTask]);
    const reviewed = rebuildOn(first, "v1");
    const second = batchWith("batch-2", [farCatalogLine]);
    const rebuilt = rebuildOn(second, "v2");

    const tasks = await passedAt(reviewed, []);
    expect(await carries(tasks, rebuilt, [])).toBe(false);
  });

  it("leaves a generated file out of the reading and keeps its source in", async () => {
    const reviewed = rebuildOn("main", "v1");
    // The generator wrote the phone file again on the batch, next to the task's line.
    const phoneDrift = batchWith("batch-1", [
      ["Localizable.strings", '"Nothing waits."', '"Nothing waits yet."'],
    ]);
    const generatedOnly = rebuildOn(phoneDrift, "v2");
    const sourceDrift = batchWith("batch-2", [nextCatalogLine]);
    const sourceMoved = rebuildOn(sourceDrift, "v3");
    const bases = [phoneDrift, sourceDrift];

    const tasks = await passedAt(reviewed, bases);
    expect(await carries(tasks, generatedOnly, bases)).toBe(true);
    expect(await carries(tasks, sourceMoved, bases)).toBe(false);
  });

  it("reads the files the base marks generated, never the ones the version marks itself", async () => {
    const marks: Edit = [
      ".gitattributes",
      "Localizable.strings linguist-generated\n",
      "Localizable.strings linguist-generated\nqueue.ts linguist-generated\n",
    ];
    const reviewed = rebuildOn("main", "v1", [...OWN, marks]);
    // A later version edits further the file its own change marked generated.
    const queueEdited = rebuildOn("main", "v2", [
      ...OWN,
      marks,
      ["queue.ts", "  return first;", "  return first ?? undefined;"],
    ]);

    const tasks = await passedAt(reviewed, []);
    expect(await carries(tasks, queueEdited, [])).toBe(false);
  });
});

// Formal verification, bounded check: every way below a later version can
// differ from the reviewed one, from either kind of reviewed base. The rule
// (INF-8988): a pass carries only when the version's own changed lines, with
// one line of context and generated files left out, equal the passed
// version's. Each case's answer is worked out from what it changes.
describe("the carry rule over every rebuild case", () => {
  const far: Edit = ["queue.ts", "number {", "number /* every waiting change */ {"];
  type Case = {
    name: string;
    /** What the base the later version builds on adds; empty for the reviewed version's own base. */
    base: Edit[];
    /** The later version's own edits. */
    own: Edit[];
    carries: boolean;
  };
  const cases: Case[] = [
    { name: "the same edits again", base: [], own: OWN, carries: true },
    { name: "rebuilt on a batch with a far edit", base: [far], own: OWN, carries: true },
    {
      name: "rebuilt on a batch that adds lines above",
      base: [
        [
          "queue.ts",
          "export function nextInLine",
          "// Changes in line.\n\nexport function nextInLine",
        ],
      ],
      own: OWN,
      carries: true,
    },
    {
      name: "rebuilt on a batch that edits another file",
      base: [["messages.json", '"The batch is held."', '"Held."']],
      own: OWN,
      carries: true,
    },
    {
      name: "rebuilt where a generated file's neighbor moved",
      base: [["Localizable.strings", '"Nothing waits."', '"Nothing waits yet."']],
      own: OWN,
      carries: true,
    },
    {
      name: "its generated file written differently",
      base: [],
      own: [...OWN, ["Localizable.strings", '"Nothing waits."', '"Nothing waits now."']],
      carries: true,
    },
    {
      name: "rebuilt where the source line above moved",
      base: [
        [
          "queue.ts",
          "  if (waiting.length === 0) return undefined;",
          "  if (!waiting.length) return;",
        ],
      ],
      own: OWN,
      carries: false,
    },
    {
      name: "rebuilt where the source line below moved",
      base: [["queue.ts", "  return first;", "  return first ?? undefined;"]],
      own: OWN,
      carries: false,
    },
    {
      name: "rebuilt where its catalog line's neighbor moved",
      base: [["messages.json", '"Nothing waits."', '"Nothing waits yet."']],
      own: OWN,
      carries: false,
    },
    {
      name: "its own source line edited",
      base: [],
      own: [
        ["queue.ts", "  const first = waiting[0];", "  const first = waiting.at(-1);"],
        ...OWN.slice(1),
      ],
      carries: false,
    },
    {
      name: "its own line's spacing changed",
      base: [],
      own: [
        ["queue.ts", "  const first = waiting[0];", "  const first = waiting.at(0); "],
        ...OWN.slice(1),
      ],
      carries: false,
    },
    { name: "an edit added", base: [], own: [...OWN, far], carries: false },
    {
      name: "its catalog edit dropped",
      base: [],
      own: [OWN[0] as Edit, OWN[2] as Edit],
      carries: false,
    },
    {
      name: "its generated file's edit dropped",
      base: [],
      own: [OWN[0] as Edit, OWN[1] as Edit],
      carries: true,
    },
    {
      name: "a file marked generated by its own change",
      base: [],
      own: [
        ...OWN,
        [
          ".gitattributes",
          "Localizable.strings linguist-generated\n",
          "Localizable.strings linguist-generated\nqueue.ts linguist-generated\n",
        ],
      ],
      carries: false,
    },
  ];

  for (const reviewedOn of ["main", "a batch"] as const)
    it(`carries exactly the cases with the same own lines, reviewed on ${reviewedOn}`, async () => {
      const start =
        reviewedOn === "main"
          ? "main"
          : batchWith("reviewed-batch", [["messages.json", '"The batch is held."', '"Held."']]);
      const reviewed = rebuildOn(start, "reviewed");
      const built = cases.map((entry, place) => {
        const on = entry.base.length ? batchWith(`case-${place}-base`, entry.base) : start;
        return { entry, on, head: rebuildOn(on, `case-${place}`, entry.own) };
      });
      const bases = [start, ...built.map((item) => item.on)].filter((sha) => sha !== "main");
      const tasks = await passedAt(reviewed, bases);

      const answers = [];
      for (const { entry, head } of built)
        answers.push({ name: entry.name, carries: await carries(tasks, head, bases) });
      expect(answers).toEqual(cases.map(({ name, carries }) => ({ name, carries })));
    }, 30_000);
});

describe("a placed task's pass across a rebuild (INF-8988)", () => {
  it("reads both versions on the computer holding them and carries only the same lines", async () => {
    const first = batchWith("batch-1", [["queue.ts", "number {", "number /* all */ {"]]);
    const reviewed = rebuildOn(first, "v1");
    const second = batchWith("batch-2", [["messages.json", '"The batch is held."', '"Held."']]);
    const sameLines = rebuildOn(second, "v2");
    const neighbor = batchWith("batch-3", [
      [
        "queue.ts",
        "  if (waiting.length === 0) return undefined;",
        "  if (!waiting.length) return;",
      ],
    ]);
    const neighborMoved = rebuildOn(neighbor, "v3");
    const batch = {
      line: [],
      receipts: [],
      leftOut: [],
      rebuilds: [
        {
          taskId: TASK,
          head: sameLines,
          on: neighbor,
          branch: "infinitary/batch",
          members: [{ taskId: "other", head: "o3" }],
          at: 3,
          earlier: [
            { on: first, members: [{ taskId: "other", head: "o1" }] },
            { on: second, members: [{ taskId: "other", head: "o2" }] },
          ],
        },
      ],
    } as unknown as BatchRecord;
    // The home's folder holds none of the task's commits; the computer running it holds them all.
    const home = scratchDir("review-carry-home-");
    git(home, "init", "-q", "-b", "main");
    const asked: { sha?: string; bases?: readonly string[] }[] = [];
    const tasks = new TaskService({ db: freshDatabase(), strict: true });
    seedTask(tasks, {
      id: TASK,
      title: "Name the waiting change",
      status: "idle",
      repoDir: home,
      repoId: "project",
      deviceId: "mac-mini",
    });
    // The computer's review read gave no reading, as an older one does.
    seedDelivery(tasks, TASK, { reviewVerdict: "pass", reviewSha: reviewed });
    const read = taskChangeReader(
      {
        workspace: {
          reviewChangeReading: (dir, sha, defaultBranch, bases) =>
            readChangeReading(dir, sha, { batchBases: bases ?? [] }),
        },
        repos: { get: (id) => (id === "project" ? { batch } : undefined) },
        machines: {
          revision: async (machine, taskId, sha, builtOn, bases) => {
            expect([machine, taskId, builtOn]).toEqual(["mac-mini", TASK, undefined]);
            asked.push({ sha, bases });
            const changeReading = await readChangeReading(repo, sha ?? "", {
              batchBases: bases ?? [],
            });
            return { headSha: sha ?? "", ...(changeReading ? { changeReading } : {}) };
          },
        },
      },
      { id: TASK, repoId: "project", deviceId: "mac-mini" },
    );
    const carry = async (head: string) => {
      const record = tasks.get(TASK);
      if (!record) throw new Error("the task is seeded");
      return carryPassedReview({ tasks, taskId: TASK, record, repoDir: home, head, read });
    };

    expect(await carry(sameLines)).toBe(true);
    expect(await carry(neighborMoved)).toBe(false);
    expect(asked.map((entry) => entry.sha)).toEqual([sameLines, reviewed, neighborMoved]);
    expect(new Set(asked.flatMap((entry) => entry.bases ?? []))).toEqual(
      new Set([first, second, neighbor]),
    );
  });
});

describe("the bases a task's readings measure from", () => {
  it("names every version the task was told to rebuild on and the open batch's", () => {
    const record: BatchRecord = {
      line: [],
      receipts: [],
      leftOut: [],
      rebuilds: [
        {
          taskId: TASK,
          head: "c3",
          on: "b3",
          branch: "infinitary/batch",
          members: [{ taskId: "other", head: "o1" }],
          at: 3,
          earlier: [
            { on: "b1", members: [{ taskId: "other", head: "o1" }] },
            { on: "b2", members: [{ taskId: "other", head: "o1" }] },
          ],
        },
        {
          taskId: "other",
          head: "o1",
          on: "x9",
          branch: "infinitary/batch",
          members: [],
          at: 2,
        },
      ],
      open: {
        branch: "infinitary/batch",
        head: "ob",
        base: "m0",
        members: [{ taskId: "other", head: "o1" }],
        since: 4,
      },
    } as unknown as BatchRecord;

    expect(readingBatchBases(record, TASK).sort()).toEqual(["b1", "b2", "b3", "ob"]);
    expect(readingBatchBases(record, "other").sort()).toEqual(["ob", "x9"]);
  });

  it("names the held version a declared fix is carried from", () => {
    const record = {
      line: [],
      receipts: [],
      leftOut: [],
      repairSet: {
        held: ["h2", "h1"],
        members: [],
        sentBack: [],
        fixes: [{ taskId: TASK, base: "h1" }],
      },
    } as unknown as BatchRecord;

    expect(readingBatchBases(record, TASK)).toEqual(["h1"]);
  });
});
