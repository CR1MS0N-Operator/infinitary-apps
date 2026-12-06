import type { PanelCommand } from "@shared/keyboard";
import { keymapSnapshot, presetKeymap } from "@shared/keymap";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";

const CURSOR_MOVES_TITLE = "Cursor movement and goal column";

import { cursorChar, cursorDrawn, strip } from "./cardVisual";
import { seededHome } from "./freshHome";
import { bodyDrawn, inCardBody, inShown, stageAtRest } from "./stack";
import { openSize, openWindow } from "./window";

/**
 * INF-9440 (vim-default): under Vim (even with customized keys), cursor waits unseen at rest,
 * ↓/↑/Space scroll and carry it, first move key shows it with focus on the card, j/k keep goal
 * column across shorter lines, and Esc hides it.
 */
test("vim-default waits unseen, scrolls with arrows/Space, moves with goal column, and hides on Esc", async () => {
  const bridge = fakeBridge(await seededHome());
  const customVim = {
    saved: {
      ...presetKeymap("vim"),
      keys: { "cards.minimize": [{ key: "x", when: "not-typing" as const }] },
    },
    unreadable: false,
  };
  bridge.answer("inf:keyboard:keymap", keymapSnapshot(customVim, 1));
  bridge.answer("inf:keyboard:panels", (panels) =>
    keymapSnapshot(customVim, 1, panels as PanelCommand[]),
  );
  await openSize();
  await openWindow(bridge);
  const frame = await bodyDrawn(CURSOR_MOVES_TITLE);
  await stageAtRest();

  const entry = document.querySelector<HTMLElement>('[data-stage-entry="shown"]');
  const scroller = inShown("[data-card-body]") as HTMLElement;
  if (!entry) throw new Error("missing shown card");
  entry.focus();

  // At rest: cursor is unseen and no strip shows.
  expect(await cursorDrawn(CURSOR_MOVES_TITLE)).toBe(false);
  expect(strip()).toBeNull();

  // ↓ scrolls as built without showing the cursor.
  await userEvent.keyboard("{ArrowDown}");
  await expect.poll(() => scroller.scrollTop).toBeGreaterThan(0);
  expect(await cursorDrawn(CURSOR_MOVES_TITLE)).toBe(false);
  scroller.scrollTo({ top: 0 });

  // First move key (w) shows the cursor as an aria-hidden solid block and keeps focus on the card.
  await userEvent.keyboard("w");
  await expect.poll(() => cursorDrawn(CURSOR_MOVES_TITLE)).toBe(true);
  await expect.poll(() => cursorChar(CURSOR_MOVES_TITLE)).toBe("b");
  expect(document.activeElement).toBe(entry);
  expect(document.activeElement).not.toBe(frame);
  expect(
    await inCardBody(CURSOR_MOVES_TITLE, () =>
      document.querySelector("[data-inf-cursor]")?.getAttribute("aria-hidden"),
    ),
  ).toBe("true");
  await expect.poll(() => strip()?.getAttribute("data-visual-keys")).toBe("cursor");
  expect(strip()?.textContent).toContain("Hide");

  // Move to "charlie" (w), then j onto short line "Hi.", then j onto "One two three..." — goal column preserved!
  await userEvent.keyboard("w");
  await expect.poll(() => cursorChar(CURSOR_MOVES_TITLE)).toBe("c");
  const colBefore = await inCardBody(CURSOR_MOVES_TITLE, () => {
    const r = document.querySelector("[data-inf-cursor]")?.getBoundingClientRect();
    return r ? r.left : 0;
  });
  await userEvent.keyboard("j");
  await expect.poll(() => cursorChar(CURSOR_MOVES_TITLE)).toBe(".");
  await userEvent.keyboard("j");
  const colAfter = await inCardBody(CURSOR_MOVES_TITLE, () => {
    const r = document.querySelector("[data-inf-cursor]")?.getBoundingClientRect();
    return r ? r.left : 0;
  });
  expect(Math.abs(colAfter - colBefore)).toBeLessThan(12);

  // e, b, 0, $, G, Home all work.
  await userEvent.keyboard("0");
  await expect.poll(() => cursorChar(CURSOR_MOVES_TITLE)).toBe("O");
  await userEvent.keyboard("e");
  await expect.poll(() => cursorChar(CURSOR_MOVES_TITLE)).toBe("e");
  await userEvent.keyboard("b");
  await expect.poll(() => cursorChar(CURSOR_MOVES_TITLE)).toBe("O");
  await userEvent.keyboard("$");
  await expect.poll(() => cursorChar(CURSOR_MOVES_TITLE)).toBe(".");
  await userEvent.keyboard("G");
  await expect.poll(() => scroller.scrollTop).toBeGreaterThan(100);
  await userEvent.keyboard("{Home}");
  await expect.poll(() => cursorChar(CURSOR_MOVES_TITLE)).toBe("A");

  // Space scrolls and carries the cursor into the new viewport.
  const topBeforeSpace = scroller.scrollTop;
  const cursorTopBefore = await inCardBody(CURSOR_MOVES_TITLE, () => {
    const el = document.querySelector<HTMLElement>("[data-inf-cursor]");
    return el ? Number.parseFloat(el.style.top || "0") : 0;
  });
  await userEvent.keyboard(" ");
  await expect.poll(() => scroller.scrollTop).toBeGreaterThan(topBeforeSpace);
  await expect
    .poll(() =>
      inCardBody(CURSOR_MOVES_TITLE, () => {
        const el = document.querySelector<HTMLElement>("[data-inf-cursor]");
        return el ? Number.parseFloat(el.style.top || "0") : 0;
      }),
    )
    .toBeGreaterThan(cursorTopBefore + 50);

  // Esc hides the cursor.
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => cursorDrawn(CURSOR_MOVES_TITLE)).toBe(false);
  await expect.poll(strip).toBeNull();

  // Click in the body followed by a move key starts the cursor where the click left it.
  scroller.scrollTo({ top: 0 });
  const clickAt = await inCardBody(CURSOR_MOVES_TITLE, () => {
    const p = document.querySelector("p");
    if (!p?.firstChild) throw new Error("missing first paragraph");
    const range = document.createRange();
    range.setStart(p.firstChild, 6); // "bravo"
    range.setEnd(p.firstChild, 7);
    const rect = range.getBoundingClientRect();
    return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) };
  });
  await userEvent.click(frame, { position: clickAt });
  await new Promise((r) => setTimeout(r, 30));
  await userEvent.keyboard("w");
  await expect.poll(() => cursorDrawn(CURSOR_MOVES_TITLE)).toBe(true);
  await expect.poll(() => cursorChar(CURSOR_MOVES_TITLE)).toBe("c");
  expect(document.activeElement).toBe(entry);

  // Click in the body followed by a main-routed move (j -> ArrowDown via inf:keyboard:move)
  // also starts the cursor via handleFrameCursorMove and returns focus to the card.
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => cursorDrawn(CURSOR_MOVES_TITLE)).toBe(false);
  await userEvent.click(frame, { position: clickAt });
  await new Promise((r) => setTimeout(r, 30));
  bridge.push("inf:keyboard:move", { key: "ArrowDown", frame: frame.name });
  await expect.poll(() => cursorDrawn(CURSOR_MOVES_TITLE)).toBe(true);
  await expect.poll(() => cursorChar(CURSOR_MOVES_TITLE)).toBe(".");
  expect(document.activeElement).toBe(entry);
});
