import { addColumn } from "./addColumn";
import type { AppDatabase } from "./db";

/**
 * The settings a repository's own `.infinitary/settings.json` applied
 * (docs/project-files.md, "Settings"): one nullable JSON column on the
 * repository's row, holding the commit they came from, when they applied
 * and what the file set. Null on every existing row, which keeps the
 * app's own saved scope, rigor and Require pull request checks.
 * `RepoRegistry` is the only writer. The published `v_repos_v1` reads the
 * file's rigor from it, so undoing it drops the published views first
 * (`dropViews`), then the column; the next open re-creates the views, which
 * read the saved rigor once the column is gone.
 */
export function addProjectFileSettingsColumn(db: AppDatabase): void {
  addColumn(db, "repos", "file_settings_json", "TEXT");
}
