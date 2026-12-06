/**
 * The saved-data step for settings from a repository's own files (INF-8221's
 * approved plan, the project-file-settings part;
 * docs/saved-data-compatibility.md, "Settings from a repository's own
 * files"): a repository saved before it keeps the settings the app saved,
 * and the file's values never overwrite them.
 */
import { expect, it } from "vitest";
import { tmpUserData } from "../../../tests/helpers/migrations";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { RepoRegistry } from "../workspace/repoRegistry";
import { seedProject } from "../workspace/seedProject";
import { openDatabase } from "./db";
import { MIGRATIONS } from "./migrations";
import { addProjectFileSettingsColumn } from "./projectFileSettingsMigration";

const BEFORE = MIGRATIONS.indexOf(addProjectFileSettingsColumn);

it("keeps a repository's saved settings beneath what its file sets", () => {
  expect(BEFORE).toBeGreaterThan(0);
  const dir = tmpUserData();
  const older = openDatabase(dir, BEFORE);
  seedProject(older, {
    id: "repo-harbour",
    name: "harbour",
    path: "/projects/harbour",
    rigor: "quick",
  });
  older.prepare("UPDATE repos SET scope = ? WHERE id = ?").run("Tide tables.", "repo-harbour");
  older.close();

  const db = openDatabase(dir);
  const registry = new RepoRegistry(db, scratchDir("infinitary-fleet-"));
  expect(registry.get("repo-harbour")).toMatchObject({ scope: "Tide tables.", rigor: "quick" });
  expect(registry.get("repo-harbour")?.fileSettings).toBeUndefined();
  registry.applyFileSettings("repo-harbour", "a".repeat(40), { rigor: "reviewed" });
  expect(registry.get("repo-harbour")).toMatchObject({ scope: "Tide tables.", rigor: "reviewed" });
  expect(db.prepare("SELECT rigor, scope FROM repos WHERE id = ?").get("repo-harbour")).toEqual({
    rigor: "quick",
    scope: "Tide tables.",
  });
  db.close();
});
