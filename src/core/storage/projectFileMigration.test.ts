/**
 * The saved-data step for rules from a project's own files (INF-8221's
 * approved plan, the project-file-rules part; docs/saved-data-compatibility.md,
 * "Rules from a repository's own files"): a rule saved before it reads back
 * as a rule of the app, with no source, and one repository's key names one
 * rule, so a second row for it is refused.
 */
import { expect, it } from "vitest";
import { tmpUserData } from "../../../tests/helpers/migrations";
import { openDatabase } from "./db";
import { MIGRATIONS } from "./migrations";
import { addProjectFileRuleColumns } from "./projectFileMigration";
import { type ScheduleRecord, ScheduleStore } from "./scheduleStore";

const BEFORE = MIGRATIONS.indexOf(addProjectFileRuleColumns);

const rule = (id: string, extra: Partial<ScheduleRecord> = {}): ScheduleRecord => ({
  id,
  spec: { kind: "every", minutes: 60 },
  prompt: "Reply to each outside reporter.",
  nextFire: 1_796_000_000_000,
  createdAt: 1_795_000_000_000,
  captainRequested: true,
  name: "Outside intake",
  state: "enabled",
  revision: 3,
  ...extra,
});

it("keeps a rule saved before as the app's own, and keeps one rule per repository and key", () => {
  expect(BEFORE).toBeGreaterThan(0);
  const dir = tmpUserData();
  const older = openDatabase(dir, BEFORE);
  new ScheduleStore(older).insert(rule("saved"));
  older.close();

  const db = openDatabase(dir);
  const store = new ScheduleStore(db);
  expect(store.get("saved")).toEqual(rule("saved"));
  const source = { repoId: "repo-harbour", key: "outside-intake", commit: "a".repeat(40) };
  store.insert(rule("from-file", { source, state: "draft", captainRequested: false }));
  expect(store.get("from-file")?.source).toEqual(source);
  expect(() =>
    store.insert(rule("again", { source, state: "draft", captainRequested: false })),
  ).toThrow("UNIQUE constraint failed");
  db.close();
});
