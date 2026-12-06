import type { PanelCommand } from "@shared/keyboard";
import { keymapSnapshot, presetKeymap } from "@shared/keymap";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";

const CURSOR_ANSWERS_TITLE = "Schedule the nightly export";

import { command, cursorDrawn, strip } from "./cardVisual";
import { seededHome } from "./freshHome";
import { bodyDrawn, inCardBody, stageAtRest } from "./stack";
import { openSize, openWindow } from "./window";

/**
 * INF-9440 (item 5): answering decisions from the cursor with {/}, Space, Enter, 1-9,
 * Something else typing + Esc return, default button past last question, and held-Enter once.
 */
test("cursor answers decisions with {/}, Space, Enter, 1-9, Something else typing, and held-Enter guard", async () => {
  const bridge = fakeBridge(await seededHome());
  const vim = { saved: presetKeymap("vim"), unreadable: false };
  bridge.answer("inf:keyboard:keymap", keymapSnapshot(vim, 1));
  bridge.answer("inf:keyboard:panels", (panels) =>
    keymapSnapshot(vim, 1, panels as PanelCommand[]),
  );
  await openSize();
  await openWindow(bridge);
  const frame = await bodyDrawn(CURSOR_ANSWERS_TITLE);
  await stageAtRest();

  const entry = document.querySelector<HTMLElement>('[data-stage-entry="shown"]');
  if (!entry) throw new Error("missing shown card");
  entry.focus();

  // At rest (before any move key shows the cursor), cards.next-question (} / Cmd+J)
  // keeps focusing the question's own input without entering cursor mode.
  command(bridge, "cards.next-question");
  await expect.poll(() => document.activeElement === frame).toBe(true);
  await expect
    .poll(() =>
      inCardBody(
        CURSOR_ANSWERS_TITLE,
        () => (document.activeElement as HTMLInputElement | null)?.value ?? "",
      ),
    )
    .toBe("week");
  expect(await cursorDrawn(CURSOR_ANSWERS_TITLE)).toBe(false);

  // Return to the card and show the cursor at the top with a move key, then } steps to
  // question 1, landing on Recommended ("Every week") with answer keys first in strip.
  entry.focus();
  await userEvent.keyboard("w");
  await expect.poll(() => cursorDrawn(CURSOR_ANSWERS_TITLE)).toBe(true);
  command(bridge, "cards.next-question");
  await expect.poll(() => strip()?.textContent).toContain("Pick and next");
  expect(strip()?.textContent).toContain("1–3");

  // Space picks the option under the cursor ("week") and stays.
  await userEvent.keyboard(" ");
  await expect
    .poll(() =>
      inCardBody(
        CURSOR_ANSWERS_TITLE,
        () => document.querySelector<HTMLInputElement>('input[value="week"]')?.checked ?? false,
      ),
    )
    .toBe(true);

  // 1 picks the first option ("night") anywhere in the question.
  await userEvent.keyboard("1");
  await expect
    .poll(() =>
      inCardBody(
        CURSOR_ANSWERS_TITLE,
        () => document.querySelector<HTMLInputElement>('input[value="night"]')?.checked ?? false,
      ),
    )
    .toBe(true);

  // 3 picks Something else and opens its text field with focus in the frame; Esc returns to cursor!
  await userEvent.keyboard("3");
  await expect.poll(() => document.activeElement === frame).toBe(true);
  await userEvent.keyboard("Every Monday");
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => cursorDrawn(CURSOR_ANSWERS_TITLE)).toBe(true);
  await expect.poll(() => document.activeElement === entry).toBe(true);

  // 1 picks "Every night" again, then Enter advances to question 2 (checkboxes).
  await userEvent.keyboard("1");
  await userEvent.keyboard("{Enter}");
  // Space ticks first checkbox ("titles"), Enter advances past last question to Approve button.
  await userEvent.keyboard(" ");
  await expect
    .poll(() =>
      inCardBody(
        CURSOR_ANSWERS_TITLE,
        () => document.querySelector<HTMLInputElement>('input[value="titles"]')?.checked ?? false,
      ),
    )
    .toBe(true);
  await userEvent.keyboard("{Enter}");
  await expect
    .poll(() => (document.activeElement as HTMLElement | null)?.textContent ?? "")
    .toContain("Approve");

  // { from the default button brings the cursor back to the last question!
  command(bridge, "cards.previous-question");
  await expect.poll(() => cursorDrawn(CURSOR_ANSWERS_TITLE)).toBe(true);
  await expect.poll(() => document.activeElement === entry).toBe(true);

  // Move to the <select> ("Format"), press Enter to focus it, Esc returns to cursor.
  await userEvent.keyboard("j");
  await userEvent.keyboard("j");
  await userEvent.keyboard("j");
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => document.activeElement === frame).toBe(true);
  await expect
    .poll(() => inCardBody(CURSOR_ANSWERS_TITLE, () => document.activeElement?.tagName ?? ""))
    .toBe("SELECT");
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => cursorDrawn(CURSOR_ANSWERS_TITLE)).toBe(true);
  await expect.poll(() => document.activeElement === entry).toBe(true);

  // Move to the link ("Export docs") and press Enter: opens the external URL.
  const openedLinks: string[] = [];
  bridge.answer("inf:app:open-external", (url) => {
    openedLinks.push(String(url));
    return { ok: true };
  });
  await userEvent.keyboard("j");
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => openedLinks).toContain("https://example.com/export");
  await expect.poll(() => document.activeElement === entry).toBe(true);
  await expect.poll(() => cursorDrawn(CURSOR_ANSWERS_TITLE)).toBe(true);

  // Move to "Ping once" button: Enter + held repeat Enter fires the action only once.
  const actionsFired: string[] = [];
  bridge.answer("inf:cards:act", (_cardId, actionId) => {
    actionsFired.push(String(actionId));
    return {};
  });
  await userEvent.keyboard("j");
  entry.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, repeat: false }),
  );
  entry.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, repeat: true }),
  );
  entry.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, repeat: true }),
  );
  await expect.poll(() => actionsFired.length).toBe(1);
  expect(actionsFired).toEqual(["ping"]);
});
