import { CardStore } from "../../../src/core/storage/cardStore";
import { openDatabase } from "../../../src/core/storage/db";
import type { HomeRead } from "../browserFreshHome";

const ID = "card-cursor-moves";
export const asked: HomeRead[] = [["inf:cards:thread", [ID]]];

export const CURSOR_MOVES_TITLE = "Cursor movement and goal column";

/** Long and short lines followed by overflow paragraphs to test goal column and scroll carry. */
export default async function seed(userDataDir: string): Promise<void> {
  const db = openDatabase(userDataDir);
  try {
    new CardStore(db).upsert({
      id: ID,
      author: "firstmate",
      meta: "firstmate",
      title: CURSOR_MOVES_TITLE,
      body:
        `<p>Alpha bravo charlie delta echo foxtrot.</p>` +
        `<p>Hi.</p>` +
        `<p>One two three four five six seven eight.</p>` +
        Array.from(
          { length: 24 },
          (_, i) =>
            `<p>Paragraph ${i + 1} with enough words to overflow the card body smoothly.</p>`,
        ).join(""),
      actions: [{ id: "done", label: "Got it", variant: "primary", default: true }],
      priority: 30,
      status: "ready",
      createdAt: Date.now(),
    });
  } finally {
    db.close();
  }
}
