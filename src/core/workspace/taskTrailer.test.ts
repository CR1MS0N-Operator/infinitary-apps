import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { appPathsFor } from "../paths";
import { git } from "./git";
import { installTaskTrailerHook, withTaskTrailer } from "./taskTrailer";
import { WorkspaceService } from "./workspaceService";

// Commit-to-task provenance (the user's approved environment-contract plan):
// a task branch's commits carry the Infinitary-Task trailer, whatever
// committer made them, and a repository's own hook is never overwritten.
// Real git throughout: the behavior under test is git's hook machinery.
vi.setConfig({ testTimeout: 15_000 });

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

function repo(): string {
  const dir = scratchDir("infinitary-trailer-");
  execFileSync("git", ["-C", dir, "init", "-q", "-b", "main"]);
  execFileSync("git", ["-C", dir, "config", "user.name", "t"]);
  execFileSync("git", ["-C", dir, "config", "user.email", "t@localhost"]);
  writeFileSync(join(dir, "f"), "x\n");
  execFileSync("git", ["-C", dir, "add", "f"]);
  execFileSync("git", ["-C", dir, "commit", "-qm", "init"]);
  return dir;
}

function commitIn(dir: string, message: string): string {
  writeFileSync(join(dir, "f"), `${readFileSync(join(dir, "f"), "utf8")}more\n`);
  execFileSync("git", ["-C", dir, "add", "f"]);
  execFileSync("git", ["-C", dir, "commit", "-qm", message]);
  return execFileSync("git", ["-C", dir, "log", "-1", "--format=%B"], { encoding: "utf8" });
}

describe("withTaskTrailer", () => {
  // The host's own commits never run hooks, so the trailer joins the message text itself.
  it("appends the trailer after one blank line", () => {
    expect(withTaskTrailer("the body", "INF-42")).toBe("the body\n\nInfinitary-Task: INF-42");
  });

  it("leaves a message that already carries a task trailer whole", () => {
    const message = "the body\n\nInfinitary-Task: INF-42";
    expect(withTaskTrailer(message, "INF-42")).toBe(message);
  });

  it("writes the trailer alone for an empty body", () => {
    expect(withTaskTrailer("", "INF-42")).toBe("Infinitary-Task: INF-42");
  });
});

describe("installTaskTrailerHook", () => {
  it("appends the task trailer to commits on a marked branch, and never twice", async () => {
    const dir = repo();
    execFileSync("git", ["-C", dir, "config", "branch.main.infinitarytaskkey", "SCR-99"]);
    await installTaskTrailerHook(dir);
    const message = commitIn(dir, "feat: the work");
    expect(message).toContain("Infinitary-Task: SCR-99");
    expect(message.match(/Infinitary-Task/g)).toHaveLength(1);
    // A second commit proves the hook is stable across runs, not a one-time transplant.
    const second = commitIn(dir, "fix: more work");
    expect(second.match(/Infinitary-Task/g)).toHaveLength(1);
  });

  it("writes nothing on a branch with no task mark", async () => {
    const dir = repo();
    await installTaskTrailerHook(dir);
    expect(commitIn(dir, "feat: own branch work")).not.toContain("Infinitary-Task");
  });

  it("chains the repository's own prepare-commit-msg instead of overwriting it", async () => {
    const dir = repo();
    const hooks = join(dir, ".git", "hooks");
    mkdirSync(hooks, { recursive: true });
    writeFileSync(
      join(hooks, "prepare-commit-msg"),
      '#!/bin/sh\necho "Repo-Note: theirs" >> "$1"\n',
    );
    chmodSync(join(hooks, "prepare-commit-msg"), 0o755);
    execFileSync("git", ["-C", dir, "config", "branch.main.infinitarytaskkey", "SCR-100"]);
    await installTaskTrailerHook(dir);
    const message = commitIn(dir, "feat: chained");
    expect(message).toContain("Infinitary-Task: SCR-100");
    expect(message).toContain("Repo-Note: theirs");
    // The original text is kept whole in the chain, byte for byte.
    expect(readFileSync(join(hooks, "prepare-commit-msg.infinitary-chained"), "utf8")).toBe(
      '#!/bin/sh\necho "Repo-Note: theirs" >> "$1"\n',
    );
  });

  it("reinstalling over itself changes nothing", async () => {
    const dir = repo();
    await installTaskTrailerHook(dir);
    const before = readFileSync(join(dir, ".git", "hooks", "prepare-commit-msg"), "utf8");
    await installTaskTrailerHook(dir);
    expect(readFileSync(join(dir, ".git", "hooks", "prepare-commit-msg"), "utf8")).toBe(before);
    expect(existsSync(join(dir, ".git", "hooks", "prepare-commit-msg.infinitary-chained"))).toBe(
      false,
    );
  });

  // A chained hook that refuses a commit must still refuse it: the trailer
  // rides an accepted commit, never converts a refused one into an accepted one.
  it("lets the repository's own hook refuse a commit, as git does", async () => {
    const dir = repo();
    const hooks = join(dir, ".git", "hooks");
    mkdirSync(hooks, { recursive: true });
    writeFileSync(join(hooks, "prepare-commit-msg"), "#!/bin/sh\nexit 1\n");
    chmodSync(join(hooks, "prepare-commit-msg"), 0o755);
    execFileSync("git", ["-C", dir, "config", "branch.main.infinitarytaskkey", "SCR-101"]);
    await installTaskTrailerHook(dir);
    writeFileSync(join(dir, "g"), "y\n");
    execFileSync("git", ["-C", dir, "add", "g"]);
    expect(() =>
      execFileSync("git", ["-C", dir, "commit", "-qm", "feat: refused"], { stdio: "pipe" }),
    ).toThrow();
    expect(
      execFileSync("git", ["-C", dir, "log", "--format=%s"], { encoding: "utf8" }),
    ).not.toContain("feat: refused");
  });

  // husky and its peers move the folder with core.hooksPath; a hook written to
  // the common folder would never run, with nothing to show for it.
  it("installs where core.hooksPath points, and never inside the working copy", async () => {
    const dir = repo();
    const inside = join(dir, ".husky", "_");
    execFileSync("git", ["-C", dir, "config", "core.hooksPath", inside]);
    execFileSync("git", ["-C", dir, "config", "branch.main.infinitarytaskkey", "SCR-102"]);
    const refused = await installTaskTrailerHook(dir);
    expect(existsSync(join(dir, ".git", "hooks", "prepare-commit-msg"))).toBe(false);
    // A folder inside the working copy is reported, never written: a hook
    // file there would join the crewmate's own commits.
    expect(existsSync(join(inside, "prepare-commit-msg"))).toBe(false);
    const outside = scratchDir("infinitary-trailer-hooks-");
    execFileSync("git", ["-C", dir, "config", "core.hooksPath", outside]);
    expect(await installTaskTrailerHook(dir)).toEqual({ installed: true });
    expect(readFileSync(join(outside, "prepare-commit-msg"), "utf8")).toContain(
      "Infinitary commit provenance",
    );
    expect(commitIn(dir, "feat: moved hooks")).toContain("Infinitary-Task: SCR-102");
    // A relative path is read against each working copy, so the same repository
    // runs hooks from another folder in a linked tree; the answer names the one
    // it refused rather than calling the folder shared.
    const linked = scratchDir("infinitary-trailer-linked-");
    execFileSync("git", ["-C", dir, "config", "core.hooksPath", ".husky/_"]);
    execFileSync("git", ["-C", dir, "worktree", "add", "-q", linked, "-b", "linked"]);
    expect(await installTaskTrailerHook(linked)).toEqual({
      installed: false,
      gap: "inside-working-copy",
      hooksDir: join(linked, ".husky", "_"),
    });
    expect(refused).toEqual({
      installed: false,
      gap: "inside-working-copy",
      hooksDir: inside,
    });
  });

  // /dev/null is how a repository switches hooks off, and provisioning awaits
  // this install: a throw here would stop a task from starting at all.
  it("reports a hooks path that is not a folder, and never throws from provisioning", async () => {
    const dir = repo();
    execFileSync("git", ["-C", dir, "config", "core.hooksPath", "/dev/null"]);
    expect(await installTaskTrailerHook(dir)).toEqual({
      installed: false,
      gap: "not-a-folder",
      hooksDir: "/dev/null",
    });
  });

  it("a commit in a new task worktree carries the task key trailer", async () => {
    const userData = scratchDir("infinitary-ws-trailer-");
    const workspace = new WorkspaceService(appPathsFor(userData));
    const made = await workspace.createTaskWorktree(
      "abcd1234ef",
      undefined,
      undefined,
      undefined,
      undefined,
      "INF-77",
    );
    execFileSync("git", ["-C", made.cwd, "config", "user.name", "t"]);
    execFileSync("git", ["-C", made.cwd, "config", "user.email", "t@localhost"]);
    writeFileSync(join(made.cwd, "task-file"), "the task's work\n");
    execFileSync("git", ["-C", made.cwd, "add", "task-file"]);
    execFileSync("git", ["-C", made.cwd, "commit", "-qm", "feat: task work"]);
    const message = execFileSync("git", ["-C", made.cwd, "log", "-1", "--format=%B"], {
      encoding: "utf8",
    });
    expect(message).toContain("Infinitary-Task: INF-77");
    expect(
      await git(made.cwd, ["config", "--get", `branch.${made.branch}.infinitarytaskkey`]),
    ).toBe("INF-77");
    // The repository's shared hooks folder holds the installer, so a second
    // worktree of the same repository is covered without another install.
    const common = await git(made.cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
    expect(existsSync(join(common, "hooks", "prepare-commit-msg"))).toBe(true);
  });

  // A relative core.hooksPath is read against the folder git runs in, so the
  // repository and the task's own copy may name two different folders. The
  // hook has to land where the crewmate commits, not where the repository sits.
  it("installs a relative hooks path where the crewmate commits", async () => {
    const dir = repo();
    execFileSync("git", ["-C", dir, "config", "core.hooksPath", "../githooks"]);
    const workspace = new WorkspaceService(appPathsFor(scratchDir("infinitary-ws-relative-")));
    const made = await workspace.createTaskWorktree(
      "eeee5555",
      dir,
      undefined,
      undefined,
      undefined,
      "INF-78",
    );
    // From the copy, the relative path names the folder beside it; from the
    // repository, it would have named one beside the repository.
    const committed = join(dirname(made.cwd), "githooks");
    expect(existsSync(join(committed, "prepare-commit-msg"))).toBe(true);
    expect(existsSync(join(dir, ".git", "hooks", "prepare-commit-msg"))).toBe(false);
    execFileSync("git", ["-C", made.cwd, "config", "user.name", "t"]);
    execFileSync("git", ["-C", made.cwd, "config", "user.email", "t@localhost"]);
    writeFileSync(join(made.cwd, "relative-file"), "the task's work\n");
    execFileSync("git", ["-C", made.cwd, "add", "relative-file"]);
    execFileSync("git", ["-C", made.cwd, "commit", "-qm", "feat: relative hooks"]);
    const message = execFileSync("git", ["-C", made.cwd, "log", "-1", "--format=%B"], {
      encoding: "utf8",
    });
    expect(message).toContain("Infinitary-Task: INF-78");
  });
});
