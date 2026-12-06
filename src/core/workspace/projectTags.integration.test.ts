/**
 * The ancestry answers a tag look keeps (docs/task-record.md, "A tag wait").
 * Every look asked git again for each tag older than a wait's first holding
 * one; on a project with 35 open tag waits and 87 tags that was 2,739
 * `merge-base` processes every five minutes. Each case builds real git in
 * scratch folders and counts the git processes `holds` starts.
 */

import { execFileSync } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { holds, KeptAncestry } from "./projectTags";

// This file chains real git and is not about the utility-QoS clamp (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Each git process the product starts is counted, and still run.
vi.mock("./git", async (importOriginal) => {
  const real = await importOriginal<typeof import("./git")>();
  return { ...real, git: vi.fn(real.git) };
});
const { git: productGit } = await import("./git");
const started = () => vi.mocked(productGit).mock.calls.length;

const IDENTITY = ["-c", "user.name=Test", "-c", "user.email=test@localhost"];
const run = (dir: string, ...args: string[]) =>
  execFileSync("git", ["-C", dir, ...IDENTITY, ...args], { encoding: "utf8" }).trim();

/** A folder with three commits on main, oldest first. */
function history(): { folder: string; commits: string[] } {
  const folder = scratchDir("infinitary-ancestry-");
  run(folder, "init", "--quiet", "--initial-branch=main");
  const commits = ["first", "second", "third"].map((title) => {
    run(folder, "commit", "--quiet", "--allow-empty", "-m", title);
    return run(folder, "rev-parse", "HEAD");
  });
  return { folder, commits };
}

describe("holds", () => {
  it("asks git nothing for a pair it already answered, either way", async () => {
    const { folder, commits } = history();
    const [first, , third] = commits as [string, string, string];
    const before = started();
    expect(await holds(folder, first, third)).toBe(true);
    expect(await holds(folder, third, first)).toBe(false);
    expect(started() - before).toBe(2);

    expect(await holds(folder, first, third)).toBe(true);
    expect(await holds(folder, third, first)).toBe(false);
    expect(started() - before).toBe(2);
  });

  it("keeps no answer from a git failure, so a commit fetched later is found", async () => {
    const upstream = history();
    const folder = scratchDir("infinitary-ancestry-clone-");
    run(folder, "clone", "--quiet", upstream.folder, ".");
    run(upstream.folder, "commit", "--quiet", "--allow-empty", "-m", "fourth");
    const fourth = run(upstream.folder, "rev-parse", "HEAD");
    const kept = new KeptAncestry(10);

    // The folder lacks the commit: git fails with "Not a valid commit name", not "not an ancestor".
    expect(await holds(folder, upstream.commits[0] as string, fourth, kept)).toBe(false);
    expect(kept.size).toBe(0);

    run(folder, "fetch", "--quiet", "origin");
    const before = started();
    expect(await holds(folder, upstream.commits[0] as string, fourth, kept)).toBe(true);
    expect(started() - before).toBe(1);
  });

  it("keeps no 'not an ancestor' from a shallow folder, so deepening it finds the commit", async () => {
    const upstream = history();
    const [first, second, third] = upstream.commits as [string, string, string];
    run(upstream.folder, "branch", "side", first);
    // The folder holds main's newest commit and the side branch's, with the history between them cut.
    const folder = scratchDir("infinitary-ancestry-shallow-");
    run(folder, "clone", "--quiet", "--depth=1", `file://${upstream.folder}`, ".");
    run(folder, "fetch", "--quiet", "--depth=1", "origin", "side:side");
    const kept = new KeptAncestry(10);

    expect(await holds(folder, first, third, kept)).toBe(false);
    expect(kept.size).toBe(0);

    run(folder, "fetch", "--quiet", "--unshallow", "origin");
    expect(await holds(folder, first, third, kept)).toBe(true);
    expect(await holds(folder, second, first, kept)).toBe(false);
    expect(kept.size).toBe(2);
  });

  it("drops the answer asked longest ago once its limit is kept", async () => {
    const { folder, commits } = history();
    const [first, second, third] = commits as [string, string, string];
    const kept = new KeptAncestry(2);
    await holds(folder, first, second, kept);
    await holds(folder, first, third, kept);
    // Asked again, so the second pair is now the one asked longest ago.
    await holds(folder, first, second, kept);
    await holds(folder, second, third, kept);
    expect(kept.size).toBe(2);

    const before = started();
    expect(await holds(folder, first, second, kept)).toBe(true);
    expect(await holds(folder, second, third, kept)).toBe(true);
    expect(started() - before).toBe(0);
    expect(await holds(folder, first, third, kept)).toBe(true);
    expect(started() - before).toBe(1);
  });
});
