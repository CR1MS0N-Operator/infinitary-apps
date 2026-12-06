import { CardStore } from "../../../src/core/storage/cardStore";
import { openDatabase } from "../../../src/core/storage/db";
import type { HomeRead } from "../browserFreshHome";

const CARD_ID = "card-refused-link";

export const asked: HomeRead[] = [["inf:cards:thread", [CARD_ID]]];

type LinkEntry = { name: string; href: string };
type Input = { title: string; links: LinkEntry[] };

/**
 * Seeds a note card whose HTML body links to private-network plain-http
 * addresses and a loopback control (issue #628).
 */
export default function seed(userDataDir: string, { title, links }: Input): void {
  const db = openDatabase(userDataDir);
  try {
    new CardStore(db).upsert({
      id: CARD_ID,
      author: "firstmate",
      meta: "firstmate",
      priority: 30,
      title,
      body:
        "<p>The preview runs on the studio PC.</p><ul>" +
        links.map((link) => `<li><a href="${link.href}">${link.name}</a></li>`).join("") +
        "</ul>",
      status: "ready",
      createdAt: Date.now(),
      actions: [],
    });
  } finally {
    db.close();
  }
}
