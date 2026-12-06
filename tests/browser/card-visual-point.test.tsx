import type { MoveKey } from "@shared/keyboard";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { ANNOTATION_TITLE } from "../fixtures/cardAnnotations";
import { command, selected, strip, vimWindow } from "./cardVisual";
import { inCardBody } from "./stack";

/** Picking words in a card by keys (`./cardVisual`): one window per file. */
test("the window moves the end, V lights the part holding the moving end, and v from Point at starts on its first word", async () => {
  const { bridge, frame } = await vimWindow();
  const { useShellStore } = await import("../../src/renderer/src/app/store");
  frame.focus();
  command(bridge, "cards.select-words");
  await expect.poll(selected).toBe("A");
  // The window's movement commands (Vim's G, gg and j) reach the body as main sends them, as a
  // move the bridge presses (docs/keyboard.md, "Moving by a key of your own"): they move the end.
  const move = (key: MoveKey) => bridge.push("inf:keyboard:move", { key, frame: frame.name });
  move("End");
  await expect.poll(selected).toMatch(/^A change[\s\S]*The check that failed only$/);
  move("Home");
  await expect.poll(selected).toBe("A");
  move("ArrowDown");
  await expect.poll(selected).toMatch(/^A change[\s\S]*\nT$/);
  command(bridge, "cards.point-at");
  await expect.poll(() => useShellStore.getState().pointAtCard).not.toBeNull();
  await expect.poll(strip).toBeNull();
  const lit = () =>
    inCardBody(
      ANNOTATION_TITLE,
      () => document.querySelector("[data-inf-point-lit]")?.textContent ?? "",
    );
  await expect.poll(lit).toBe("The card now names the batch and the check that failed.");

  frame.focus();
  command(bridge, "cards.select-words");
  await expect.poll(selected).toBe("T");
  await expect.poll(() => useShellStore.getState().pointAtCard).toBeNull();
  await userEvent.keyboard("e");
  await expect.poll(selected).toBe("The");
});
