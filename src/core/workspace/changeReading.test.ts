import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { appPathsFor } from "../paths";
import { git } from "./git";
import { WorkspaceService } from "./workspaceService";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// INF-8988's approved part 1: with no batch version under it, the change
// reading measures from where the version meets a freshly fetched default
// branch, so main's commits newer than this folder's last fetch are never
// counted as the change's own.
it("reads a version built on a newer main than the folder last fetched as the same change", async () => {
  const workspace = new WorkspaceService(appPathsFor(scratchDir("infinitary-change-reading-")));
  const origin = scratchDir("change-reading-origin-");
  await git(origin, ["init", "-q", "--bare", "-b", "main"]);
  const writer = scratchDir("change-reading-writer-");
  await git(writer, ["clone", "-q", origin, "."]);
  const commit = async (dir: string, files: Record<string, string>, title: string) => {
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
    await git(dir, ["add", "--all"]);
    await git(dir, [
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "commit",
      "-q",
      "-m",
      title,
    ]);
    return git(dir, ["rev-parse", "HEAD"]);
  };
  const totals = "month,total\nNovember,47\n";
  await commit(writer, { "totals.csv": totals, "readme.md": "Exports\n" }, "chore: start");
  await git(writer, ["push", "-q", "origin", "main"]);

  const folder = scratchDir("change-reading-folder-");
  await git(folder, ["clone", "-q", origin, "."]);

  // The change, built on main as the folder last read it.
  await git(writer, ["switch", "-q", "-c", "inf/december"]);
  const december = { "totals.csv": `${totals}December,51\n` };
  const onOldMain = await commit(writer, december, "feat(export): add December");
  // main moves on far from the change, and the change is rebuilt on it.
  await git(writer, ["switch", "-q", "main"]);
  await commit(
    writer,
    { "readme.md": "Exports\n\nMonth totals as CSV.\n" },
    "docs: describe exports",
  );
  await git(writer, ["push", "-q", "origin", "main"]);
  await git(writer, ["switch", "-q", "-c", "inf/december-rebuilt"]);
  const onNewMain = await commit(writer, december, "feat(export): add December");
  await git(writer, ["push", "-q", "origin", "inf/december", "inf/december-rebuilt"]);
  // The folder holds both versions but has not read main since it moved.
  await git(folder, ["fetch", "-q", "origin", "inf/december", "inf/december-rebuilt"]);

  const old = await workspace.reviewChangeReading(folder, onOldMain);
  expect(old).toMatch(/^[0-9a-f]{64}$/);
  expect(await workspace.reviewChangeReading(folder, onNewMain)).toBe(old);
});
