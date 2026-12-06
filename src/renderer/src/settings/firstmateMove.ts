import * as m from "@shared/i18n/messages.generated";
import { mainMessageRefusal } from "../app/composer";
import { useShellStore } from "../app/store";
import { isView } from "../devices/viewWords";
import { isCardOverlayPage } from "../overlay/overlayPage";

export type FirstmateMoveOutcome =
  | { kind: "drafted" }
  | { kind: "cancelled" }
  | { kind: "refused"; text: string };

/** The migration ask drafted in the message box, with or without a chosen folder path. */
export function firstmateMoveDraft(path: string | null): string {
  return path ? m.welcomeStarterFirstmateDraftPath({ path }) : m.welcomeStarterFirstmateWords();
}

/**
 * Starts the kunchenguid/firstmate migration ask in the main message box
 * without sending (INF-9424, part 3): on the first mate's own computer,
 * opens the system folder picker and puts the ask with the chosen folder
 * path in the message box; on a view, puts the words alone. Cancelling the
 * picker changes nothing. Refused while the message box is held
 * (`mainMessageRefusal`).
 */
export async function startFirstmateMove(
  options: { goHome?: boolean } = {},
): Promise<FirstmateMoveOutcome> {
  const { goHome = true } = options;
  const shell = useShellStore.getState();
  const held = mainMessageRefusal(shell);
  if (held !== null) return { kind: "refused", text: held };
  let path: string | null = null;
  if (!isView(shell.thisMac)) {
    if (isCardOverlayPage()) return { kind: "refused", text: m.cardOverlayOpensWindow() };
    try {
      path = await window.infinitary.app.chooseFolder();
    } catch {
      return { kind: "refused", text: m.settingsProjectsFolderPickerFailed() };
    }
    if (!path) return { kind: "cancelled" };
    // Re-check after the async picker in case the message box became held while picking.
    const heldAfter = mainMessageRefusal(useShellStore.getState());
    if (heldAfter !== null) return { kind: "refused", text: heldAfter };
  }
  const current = useShellStore.getState();
  if (goHome) current.focusMainMessage();
  current.beginDraft(firstmateMoveDraft(path));
  return { kind: "drafted" };
}
