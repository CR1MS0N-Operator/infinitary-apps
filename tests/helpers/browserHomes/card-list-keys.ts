import { CardStore } from "../../../src/core/storage/cardStore";
import { openDatabase } from "../../../src/core/storage/db";
import type { HomeRead } from "../browserFreshHome";

type Input = { titles: string[] };

/** More rows than the list shows at once, so it scrolls. */
const COUNT = 14;

const idOf = (index: number) => `list-keys-${index + 1}`;

/** Each note's thread, read when the stage under the list shows or prepares it. */
export const asked: HomeRead[] = Array.from({ length: COUNT }, (_, i) => [
  "inf:cards:thread",
  [idOf(i)],
]);

/** Ready notes from the first mate, of one priority, the first on top. */
export default function seed(userDataDir: string, { titles }: Input): void {
  if (titles.length !== COUNT) throw new Error(`The seed stacks exactly ${COUNT} notes`);
  const db = openDatabase(userDataDir);
  try {
    const cards = new CardStore(db);
    for (const [index, title] of titles.entries())
      cards.upsert({
        id: idOf(index),
        author: "firstmate",
        meta: "firstmate",
        priority: 25,
        title,
        body: `<p>${title}.</p>`,
        actions: [],
        status: "ready",
        createdAt: 1000 + index,
      });
  } finally {
    db.close();
  }
}
