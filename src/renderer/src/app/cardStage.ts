import { isCardOverlayPage } from "../overlay/overlayPage";
import { shownEntry } from "./stack";
import { useShellStore } from "./store";

/**
 * The shown card's paging, scrolling, close and size, lent by the card layer while
 * it is up (docs/keyboard.md), so a window command pages with the arrows' own
 * slide, puts away through the shared corner and maximizes as
 * the size control does. The layer says which entry it shows, and a command
 * acts only when that is still the entry the store shows: never on another
 * card after a race.
 */
export type CardStage = {
  shownId: string;
  /** The pager's arrows: 1 is the next card, -1 the previous. */
  page: (dir: 1 | -1) => void;
  /** Pages the body without moving focus; absent for a page owned by another surface. */
  scroll?: (dir: 1 | -1) => boolean;
  /** "N new": shows the next new card besides the shown one, with a jump's crossfade. */
  showNew: () => void;
  /** The held drawing, not the pending selection, defines which cards New can reach. */
  visibleId: string | undefined;
  /**
   * The presentation-only corner: live decisions wait, notes are read, and window panels hide.
   */
  close: () => void;
  /** The shown entry is maximized (design skill ResponseCard, "Maximize"). */
  maximized: boolean;
  /** Maximizes or restores it, with the keyboard's focus on its size control. */
  toggleSize: () => void;
  /** Every shown card can be put away without ending work. */
  minimize?: () => void;
  /**
   * The thread's own collapse and the cue that opens it: folds the thread
   * into the card's foot, or puts it beside the card again. Absent while
   * the shown entry has no thread to fold.
   */
  thread?: () => void;
};

/** A card window command waits for both the selected entry and its containing window. */
export function cardReadyForCommands(
  stage: { readyCardId: string | null; cardOverlayArriving: boolean },
  selectedId: string | undefined,
): boolean {
  return selectedId !== undefined && stage.readyCardId === selectedId && !stage.cardOverlayArriving;
}

let lent: (() => CardStage | null) | null = null;
const listeners = new Set<() => void>();
let unreadSnapshot: string | null = null;

/** The store selection can stay unchanged when the drawing reveals. */
export function notifyCardStage(): void {
  const stage = cardStage();
  const next = stage ? JSON.stringify([stage.shownId, stage.visibleId]) : null;
  if (next === unreadSnapshot) return;
  unreadSnapshot = next;
  for (const listener of listeners) listener();
}

export function subscribeCardStage(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function cardStageUnreadSnapshot(): string | null {
  return unreadSnapshot;
}

/** The card layer lends its controls while it is mounted; the result takes them back. */
export function lendCardStage(read: () => CardStage | null): () => void {
  lent = read;
  return () => {
    if (lent !== read) return;
    lent = null;
    notifyCardStage();
  };
}

export function cardStage(): CardStage | null {
  return lent?.() ?? null;
}

/** Keep the field's native key when the current drawing cannot take it. */
export function scrollShownCard(dir: 1 | -1): boolean {
  if (isCardOverlayPage()) return false;
  const shell = useShellStore.getState();
  if (shell.view !== "home") return false;
  const stage = cardStage();
  if (!stage?.scroll || stage.shownId !== shownEntry(shell)?.id) return false;
  return stage.scroll(dir);
}
