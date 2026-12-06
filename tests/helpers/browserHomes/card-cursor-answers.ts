import { CardStore } from "../../../src/core/storage/cardStore";
import { openDatabase } from "../../../src/core/storage/db";
import type { HomeRead } from "../browserFreshHome";

const ID = "card-cursor-answers";
export const asked: HomeRead[] = [["inf:cards:thread", [ID]]];

export const CURSOR_ANSWERS_TITLE = "Schedule the nightly export";

/** Decision card with radio (+ Recommended + Something else), checkbox, text field, select, and action button. */
export default async function seed(userDataDir: string): Promise<void> {
  const db = openDatabase(userDataDir);
  try {
    new CardStore(db).upsert({
      id: ID,
      author: "firstmate",
      meta: "firstmate",
      title: CURSOR_ANSWERS_TITLE,
      body:
        `<p>The nightly export writes one file per project.</p>` +
        `<fieldset><legend>How often should the export run?</legend>` +
        `<label><input type="radio" name="cadence" value="night" required> Every night</label>` +
        `<label><input type="radio" name="cadence" value="week" required data-inf-recommended> Every week</label>` +
        `<label><input type="radio" name="cadence" value="other" data-inf-write-in> Something else</label>` +
        `</fieldset>` +
        `<fieldset><legend>What should each file list?</legend>` +
        `<label><input type="checkbox" name="fields" value="titles"> Task titles</label>` +
        `<label><input type="checkbox" name="fields" value="closed"> When each task closed</label>` +
        `</fieldset>` +
        `<p><label>Notes <input type="text" name="note" value=""></label></p>` +
        `<p><label>Format <select name="format"><option value="csv">CSV</option><option value="json">JSON</option></select></label></p>` +
        `<p><a href="https://example.com/export">Export docs</a></p>` +
        `<p><button type="button" data-inf-action="ping">Ping once</button></p>`,
      actions: [
        { id: "ping", label: "Ping once", variant: "secondary" },
        { id: "later", label: "Not now", variant: "secondary" },
        { id: "approve", label: "Approve", variant: "primary", default: true },
      ],
      priority: 30,
      status: "ready",
      createdAt: Date.now(),
    });
  } finally {
    db.close();
  }
}
