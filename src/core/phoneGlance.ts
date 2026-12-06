import { type Card, onStage } from "@shared/cards";
import { workingCountsOf, workingLightOf } from "@shared/nowPanel";
import { GLANCE_CARD_LIMIT, GLANCE_TASK_LIMIT, type PhonePushGlance } from "@shared/phonePush";
import type { TaskBoard } from "@shared/tasks";
import { cutText } from "@shared/textCut";

/**
 * What a sealed push tells the phone's Home Screen widget of this computer
 * (docs/phone-push.md, "What the widget is told"; INF-7404's approved plan,
 * piece 3): the record the phone's own app writes from the same board and
 * cards (`PhoneGlance.of`, ios/Infinitary/InfinitaryKit/.../PhoneGlanceFacts.swift),
 * so the widget draws the same facts whichever wrote them last.
 */

/** What the glance reads of a card. */
export type GlanceCard = Pick<
  Card,
  "id" | "taskId" | "title" | "actions" | "awaiting" | "sentBackAt" | "minimized" | "ended"
>;

/**
 * A row's title past this is cut: the widget draws at most two lines of it,
 * and every byte a row keeps is one the push's own words cannot use.
 */
export const GLANCE_TITLE_CUT = 100;

/**
 * The glance for `board` and the cards broadcast, as of `now`. The counts are
 * the phone's `PhoneProjectFocus.pills` totals: every task waiting on you, and
 * every one working now by its row's ember mark (`workingCountsOf`, INF-9261),
 * so an idle crewmate, a checks wait included, and a task resting at
 * Working's end are left out; the cards are the open stack in the broadcast's
 * order, minimized, ended and author-awaited ones left out; the working tasks
 * are the ones the working count counts, as the phone's `PhoneGlance.of` lists
 * them, the most recently written first, the board's order breaking a tie.
 */
export function glanceOf(
  board: Pick<TaskBoard, "tasks" | "projects">,
  cards: readonly GlanceCard[],
  now: number,
): PhonePushGlance {
  const { waiting, working } = workingCountsOf(board.tasks);
  const tasks = new Map(board.tasks.map((task) => [task.id, task]));
  const projects = new Map(board.projects.map((project) => [project.id, project.name]));
  const open = cards.filter((card) => onStage(card) && !card.minimized && card.ended === undefined);
  return {
    at: Math.max(0, Math.round(now)),
    waiting,
    working,
    open: open.length,
    cards: open.slice(0, GLANCE_CARD_LIMIT).map((card) => {
      const task = card.taskId ? tasks.get(card.taskId) : undefined;
      const project = task ? projects.get(task.projectId) : undefined;
      return {
        id: card.id,
        ...(card.taskId ? { task: card.taskId } : {}),
        ...(task?.key ? { key: task.key } : {}),
        title: cutText(card.title, GLANCE_TITLE_CUT),
        ask: askOf(card),
        ...(project ? { project } : {}),
      };
    }),
    tasks: board.tasks
      .map((task, index) => ({ task, index }))
      .filter(({ task }) => workingLightOf(task) === "now")
      .sort((a, b) => b.task.updatedAt - a.task.updatedAt || a.index - b.index)
      .slice(0, GLANCE_TASK_LIMIT)
      .map(({ task }) => ({
        id: task.id,
        key: task.key,
        title: cutText(task.title, GLANCE_TITLE_CUT),
      })),
  };
}

/** What a card asks: a merge, a choice among its buttons, or only to be read. */
function askOf(card: Pick<Card, "actions">): PhonePushGlance["cards"][number]["ask"] {
  if (card.actions.some((action) => action.effect?.kind === "merge")) return "merge";
  return card.actions.length === 0 ? "note" : "decision";
}

/**
 * The fullest glance whose field, `,"glance":` and its JSON, takes at most
 * `spare` bytes of a push's plain text: it keeps its counts and drops rows
 * from the end, working tasks first and then cards, and is left out only
 * when even its counts do not fit.
 */
export function fittedGlance(
  glance: PhonePushGlance | undefined,
  spare: number,
): PhonePushGlance | undefined {
  if (!glance) return undefined;
  const field = (what: PhonePushGlance) => Buffer.byteLength(`,"glance":${JSON.stringify(what)}`);
  let fitted = glance;
  while (field(fitted) > spare) {
    if (fitted.tasks.length > 0) fitted = { ...fitted, tasks: fitted.tasks.slice(0, -1) };
    else if (fitted.cards.length > 0) fitted = { ...fitted, cards: fitted.cards.slice(0, -1) };
    else return undefined;
  }
  return fitted;
}
