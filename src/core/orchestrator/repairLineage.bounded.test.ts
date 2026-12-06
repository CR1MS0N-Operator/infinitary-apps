import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { type BatchRecord, EMPTY_BATCH_RECORD } from "@shared/batches";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { openInMemoryDatabase } from "../storage/db";
import type { MergeAuthorization } from "../storage/taskRecordTypes";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { approvedBaseCandidates } from "./baseFollow";
import { lineageFacts } from "./checkChangeTool";
import { declareMergeRepair } from "./mergeAuthorization";

/**
 * The rule (docs/delivery-rigor.md, "Repairs"): a repair declared `none`
 * is accepted only when every path the repaired change touches, read from
 * the base it sits on, lies inside the approved version's own paths, read
 * from the version the approved head was built on - the default branch, a
 * batch or practice version it was told to rebuild on, or the part it was
 * built on - and every approved path is still there, unless the declaration
 * names the path. A pure rebuild onto a newer base is therefore accepted with
 * no path named, whatever the approved version sat on.
 *
 * A bounded check: every approved base below, by every new base, by every
 * repair, by every set of declared paths from the six a case can touch, runs
 * the host's own path from the record to the verdict - `approvedBaseCandidates`
 * over the task and batch records, `lineageFacts` over real git and
 * `declareMergeRepair`. The expected verdict is worked out from the files
 * each case's commits wrote, never from the code's own reading.
 */

// Integration budget (docs/test-cohorts.md): real git, one lineage read per
// case and seventy-five cases in one test, so the budget is the whole sweep's.
vi.setConfig({ testTimeout: 200_000 });

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

const run = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-C", cwd, ...args], { stdio: "pipe" })
    .toString()
    .trim();

function commit(repo: string, file: string, text: string): string {
  writeFileSync(join(repo, file), text);
  run(repo, "add", file);
  run(repo, "commit", "-m", `chore: write ${file}`);
  return run(repo, "rev-parse", "HEAD");
}

/** The approved change's own files: two commits, one file each. */
const OWN = ["own.ts", "own2.ts"];
/** Every path a case's commits can touch outside the default branch's start. */
const PATHS = ["own.ts", "own2.ts", "extra.md", "other.ts", "batch.ts", "part.ts"];

/**
 * Where the approved head was built:
 * - main: on the default branch, with no record naming a base.
 * - batch: on a held batch's version the crewmate was told to rebuild on.
 * - stale: on the same batch version, with records that also name a stray
 *   version it never sat on and the open batch carrying the change's own
 *   first commit, which an approved head built on it holds.
 * - part: on another task's approved version it was built on.
 * - fix: a held batch's fix, built on the held version, sitting in the open
 *   batch beside the changes it repairs.
 */
const BASES = ["main", "batch", "stale", "part", "fix"] as const;
/**
 * Where the repaired change sits: the newer default branch, a batch formed
 * again on it carrying the same other change and one more, a newer part.
 */
const NEW_BASES = ["main", "batch", "part"] as const;
/** What the repair did on the new base, and the files that leaves the repaired change touching. */
const REPAIRS = {
  replay: ["own.ts", "own2.ts"],
  extra: ["own.ts", "own2.ts", "extra.md"],
  drop: ["own2.ts"],
  "touch-other": ["own.ts", "own2.ts", "other.ts"],
  "edit-own": ["own.ts", "own2.ts"],
} as const;
type Repair = keyof typeof REPAIRS;

function project() {
  const repo = scratchDir("infinitary-repair-lineage-");
  run(repo, "init", "--initial-branch=main");
  run(repo, "config", "user.name", "Ada Crew");
  run(repo, "config", "user.email", "ada@example.com");
  commit(repo, "readme.md", "meter\n");
  const start = commit(repo, "other.ts", "export const other = 1;\n");
  const at = (from: string, ...files: string[]) => {
    run(repo, "checkout", "--detach", from);
    let head = from;
    for (const file of files) head = commit(repo, file, `// ${file} at ${from.slice(0, 7)}\n`);
    return head;
  };
  const batch = at(start, "batch.ts");
  const part = at(start, "part.ts");
  const stray = at(start, "stray.ts");
  const newMain = at(start, "license.md");
  const newBases = {
    main: newMain,
    batch: at(newMain, "batch.ts", "batch2.ts"),
    part: at(newMain, "part.ts"),
  };
  const ownOn = (base: string) => {
    const first = at(base, "own.ts");
    return { first, head: at(first, "own2.ts") };
  };
  const own = {
    main: ownOn(start),
    batch: ownOn(batch),
    stale: ownOn(batch),
    part: ownOn(part),
    fix: ownOn(batch),
  };
  return { repo, start, batch, part, stray, newBases, own };
}

type Project = ReturnType<typeof project>;

function repaired(
  facts: Project,
  approved: { first: string; head: string },
  onto: string,
  repair: Repair,
) {
  const { repo } = facts;
  run(repo, "checkout", "--detach", onto);
  if (repair !== "drop") run(repo, "cherry-pick", approved.first);
  run(repo, "cherry-pick", approved.head);
  if (repair === "extra") commit(repo, "extra.md", "notes\n");
  if (repair === "touch-other") commit(repo, "other.ts", "export const other = 2;\n");
  if (repair === "edit-own") commit(repo, "own.ts", "export const own = 2;\n");
  return run(repo, "rev-parse", "HEAD");
}

/** The batch record each approved base leaves for the task `own`. */
function batchRecord(facts: Project, base: (typeof BASES)[number]): BatchRecord {
  const other = [{ taskId: "other", head: facts.batch }];
  if (base === "batch") {
    return {
      ...EMPTY_BATCH_RECORD,
      rebuilds: [
        {
          taskId: "own",
          head: "a".repeat(40),
          on: facts.batch,
          branch: "infinitary/batch",
          members: other,
          at: 1,
        },
      ],
    };
  }
  if (base === "stale") {
    const carrying = [{ taskId: "own", head: facts.own.stale.first }, ...other];
    return {
      ...EMPTY_BATCH_RECORD,
      rebuilds: [
        {
          taskId: "own",
          head: "a".repeat(40),
          on: facts.own.stale.first,
          branch: "infinitary/batch",
          members: carrying,
          at: 2,
          earlier: [
            { on: facts.stray, members: [{ taskId: "stray", head: facts.stray }] },
            { on: facts.batch, members: other },
          ],
        },
      ],
      open: {
        head: facts.own.stale.first,
        base: facts.start,
        branch: "infinitary/batch",
        since: 2,
        members: carrying.map((member) => ({
          taskId: member.taskId,
          title: member.taskId,
          body: "",
          at: 2,
          branch: `inf/${member.taskId}`,
          head: member.head,
          commit: member.head,
        })),
      },
    };
  }
  if (base === "fix") {
    const member = (taskId: string, head: string) => ({
      taskId,
      title: taskId,
      body: "",
      at: 2,
      branch: `inf/${taskId}`,
      head,
      commit: head,
    });
    return {
      ...EMPTY_BATCH_RECORD,
      open: {
        head: facts.batch,
        base: facts.start,
        branch: "infinitary/batch",
        since: 2,
        members: [
          member("other", facts.batch),
          { ...member("own", facts.own.fix.head), fix: true, heldBase: facts.batch },
        ],
      },
    };
  }
  return EMPTY_BATCH_RECORD;
}

function authorization(approvedHead: string): MergeAuthorization {
  return {
    version: 1,
    id: "approval-own",
    generation: 1,
    issuer: "captain",
    at: 1,
    card: { id: "merge-card", offerId: "offer-1", actionId: "merge" },
    target: {
      repoId: "r1",
      host: "github.com",
      owner: "example",
      name: "meter",
      branch: "inf/own",
      delivery: "direct-pr",
      method: "squash",
    },
    approvedHead,
    proceedWithOpen: false,
    status: "standing",
    lineage: [],
  };
}

function subsets(paths: readonly string[]): string[][] {
  return Array.from({ length: 2 ** paths.length }, (_, mask) =>
    paths.filter((_, index) => mask & (1 << index)),
  );
}

describe("a repair declared none, read from the approved version's own base", () => {
  it("is accepted exactly when every path the two changes do not share is declared, in every bounded case", async () => {
    const facts = project();
    const declarations = subsets(PATHS);
    const wrong: string[] = [];
    let accepted = 0;
    let cases = 0;
    for (const base of BASES) {
      const tasks = new TaskService({ db: openInMemoryDatabase(), now: () => 1_000, strict: true });
      const part = seedTask(tasks, {
        id: "part",
        title: "Add the part",
        status: "completed",
        repoDir: facts.repo,
      });
      const own = seedTask(tasks, {
        id: "own",
        title: "Add the own change",
        status: "completed",
        repoDir: facts.repo,
        repoId: "r1",
        ...(base === "part"
          ? {
              shape: {
                kind: "implement",
                built_on: { task: part.key, branch: "inf/part", head: facts.part },
              },
            }
          : {}),
      });
      const record = batchRecord(facts, base);
      const builtOn = approvedBaseCandidates(tasks, own, {
        get: () => ({ batch: record }),
      });
      const approved = facts.own[base];
      for (const newBase of NEW_BASES) {
        for (const repair of Object.keys(REPAIRS) as Repair[]) {
          cases++;
          const toHead = repaired(facts, approved, facts.newBases[newBase], repair);
          const read = await lineageFacts(facts.repo, {
            approvedHead: approved.head,
            fromHead: approved.head,
            toHead,
            newBase: facts.newBases[newBase],
            ...(builtOn.length ? { builtOn } : {}),
          });
          const touched: readonly string[] = REPAIRS[repair];
          const differ = [
            ...touched.filter((path) => !OWN.includes(path)),
            ...OWN.filter((path) => !touched.includes(path)),
          ];
          for (const declared of declarations) {
            seedDelivery(tasks, own.id, { mergeAuthorization: authorization(approved.head) });
            const answer = declareMergeRepair(
              tasks,
              own.id,
              {
                fromHead: approved.head,
                toHead,
                newBase: facts.newBases[newBase],
                impact: "none",
                changedPaths: declared,
                evidence: "rebuilt the change on the newer base",
                validation: "the unit tests",
              },
              read,
              2_000,
            );
            const expected = differ.every((path) => declared.includes(path));
            const got = answer.text.startsWith("Repair accepted");
            if (got) accepted++;
            if (got !== expected) {
              wrong.push(
                `${base} base, ${newBase} new base, ${repair}, declared [${declared.join(", ")}]: expected ${expected ? "accepted" : "refused"}, got ${answer.text}`,
              );
            }
          }
        }
      }
    }
    expect(cases).toBe(BASES.length * NEW_BASES.length * Object.keys(REPAIRS).length);
    // The good outcome happens: every pure replay and own-file edit, declared with no path, among them.
    expect(accepted).toBeGreaterThan(0);
    expect(wrong.slice(0, 5)).toEqual([]);
  });
});
