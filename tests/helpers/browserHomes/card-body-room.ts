import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { cardFileId, cardFileStoredName } from "@shared/cardFiles";
import { CardStore } from "../../../src/core/storage/cardStore";
import { openDatabase } from "../../../src/core/storage/db";
import { seedTask } from "../../../src/core/tasks/seedTask";
import { TaskService } from "../../../src/core/tasks/taskService";
import type { HomeRead } from "../browserFreshHome";

const CARD_ID = "card-intake-round";
const TASK_ID = "task-intake-round";

/** The card's thread, which the window reads when the card shows. */
export const asked: HomeRead[] = [["inf:cards:thread", [CARD_ID]]];

/** What the card-body-room test's story reads back. */
type Input = {
  title: string;
  taskTitle: string;
  body: string;
  files: { name: string; bytes: number }[];
  actions: { id: string; label: string; default?: boolean }[];
  /** The captain's reply and the crewmate's answer under the card, which open its thread beside it. */
  thread?: [string, string];
};

/**
 * The card from issue #627: a crewmate's wide decision on an outside intake
 * round, with three questions, three small notes files and three choices,
 * about the captain's message that held only a picture. The core adds the
 * app's Decline when it shows the card. The card keeps only references to
 * its files; nothing here saves one.
 */
export default function seed(userDataDir: string, input: Input): void {
  const db = openDatabase(userDataDir);
  try {
    const worktreeDir = join(userDataDir, "crew", "intake-round");
    mkdirSync(worktreeDir, { recursive: true });
    const tasks = new TaskService({ db, strict: true });
    seedTask(tasks, { id: TASK_ID, title: input.taskTitle, status: "idle", worktreeDir });
    tasks.capture.openAsk({
      id: "ask-intake-round",
      text: "",
      images: [{ mimeType: "image/png" }],
    });
    tasks.capture.attachAsk("ask-intake-round", TASK_ID, "tool:spawn_crewmate", true);
    tasks.capture.closeAsk("ask-intake-round", "closed");
    const cards = new CardStore(db);
    cards.upsert({
      id: CARD_ID,
      taskId: TASK_ID,
      author: "crewmate",
      meta: input.taskTitle,
      model: "claude-opus-5-5",
      priority: 30,
      title: input.title,
      body: input.body,
      status: "ready",
      createdAt: Date.now(),
      width: "wide",
      actions: input.actions,
      files: input.files.map(({ name, bytes }) => {
        const sha256 = createHash("sha256").update(name).digest("hex");
        const id = cardFileId(TASK_ID, sha256);
        return { id, name, bytes, sha256, path: `/kept/${cardFileStoredName(id)}` };
      }),
    });
    if (input.thread) {
      cards.appendMessage({ cardId: CARD_ID, who: "captain", text: input.thread[0] });
      cards.appendMessage({ cardId: CARD_ID, who: "crewmate", text: input.thread[1] });
    }
  } finally {
    db.close();
  }
}
