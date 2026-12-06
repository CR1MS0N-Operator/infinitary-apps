import { CARD_CHAT_LABEL } from "@shared/cards";
import * as m from "@shared/i18n/messages.generated";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import {
  NOTE_COMMENT_LABEL,
  NOTE_REMOVE,
  POINT_AT,
  queuedNotesWords,
} from "../../src/shared/cardNotes";
import { ANNOTATION_RANGE, ANNOTATION_TITLE } from "../fixtures/cardAnnotations";
import { fakeBridge } from "./bridge";
import { seededHome } from "./freshHome";
import { bodyDrawn, inCardBody, stageAtRest } from "./stack";
import { openSize, openWindow } from "./window";

/**
 * Point at sits first in the card's head, before find, maximize and minimize,
 * and the reply field's row holds only the field and Add files (the captain's
 * ask, INF-9039: "i wonder whether the annotation button should move to the
 * top bar to the left of the search button (in all states)"); its key, its
 * press and the visible unsent count in the choices row stay as INF-3534 made them.
 */
test("Point at leads the card's head, keeps its keyboard action and its visible unsent count", async () => {
  await openSize();
  await openWindow(fakeBridge(await seededHome()));
  const frame = await bodyDrawn(ANNOTATION_TITLE);
  await stageAtRest();
  const point = page.getByRole("button", { name: POINT_AT, exact: true });
  const reply = page.getByRole("textbox", { name: "Reply to this card", exact: true });
  await expect.element(point).toBeVisible();
  const button = point.element();
  const field = reply.element();
  expect(button.textContent).toBe("");
  expect(button.querySelector("svg")).not.toBeNull();
  await expect.element(point).not.toHaveAttribute("title");
  const corner = button.closest("[data-card-corner]");
  if (!corner) throw new Error("Point at is not in the card's head corner");
  const cornerButtons = [...corner.querySelectorAll("button")];
  expect(cornerButtons[0]).toBe(button);
  expect(cornerButtons[1]?.getAttribute("aria-label")).toBe(m.uiCardFind());
  // The field's row holds neither Point at nor Chat, which ends the card's choices.
  const row = field.closest("[data-card-reply]");
  if (!row) throw new Error("The card drew no reply row");
  const rowNames = [...row.querySelectorAll("button")].map((b) => b.textContent ?? "");
  expect(row.querySelectorAll("[data-card-point-at]")).toHaveLength(0);
  expect(rowNames.some((name) => name.startsWith(CARD_CHAT_LABEL))).toBe(false);
  // The captain, on this change: "i'd also like to move the attachment button INTO the
  // input, placed towards the left end". Add files sits inside the pill, left of the words.
  const addFiles = page.getByRole("button", { name: m.cardThreadAddFiles(), exact: true });
  await expect.element(addFiles).toBeVisible();
  const pill = field.closest(".inf-reply-pill");
  if (!pill) throw new Error("The reply field sits in no pill");
  expect(pill.contains(addFiles.element())).toBe(true);
  expect(addFiles.element().getBoundingClientRect().right).toBeLessThanOrEqual(
    field.getBoundingClientRect().left,
  );

  button.focus();
  await userEvent.keyboard("{Tab}");
  expect(document.activeElement).toBe(cornerButtons[1]);
  await userEvent.click(point);
  await expect.element(point).toHaveAttribute("aria-pressed", "true");
  await userEvent.click(point);
  await expect.element(point).toHaveAttribute("aria-pressed", "false");
  button.focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(point).toHaveAttribute("aria-pressed", "true");

  frame.focus();
  await inCardBody(
    ANNOTATION_TITLE,
    (words) => {
      const paragraph = document.querySelector("p"),
        node = paragraph?.firstChild;
      if (!paragraph || !node) throw new Error("missing annotation example paragraph");
      const start = (node.textContent ?? "").indexOf(words);
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + words.length);
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(range);
      paragraph.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    },
    ANNOTATION_RANGE,
  );
  const comment = page.getByRole("textbox", { name: NOTE_COMMENT_LABEL });
  await expect.element(comment).toBeVisible();
  await userEvent.click(comment);
  await userEvent.keyboard("{Enter}");
  const count = page.getByText(queuedNotesWords(1), { exact: true });
  await expect.element(count).toBeVisible();
  expect(count.element().closest("[data-card-actions]")).not.toBeNull();
  await userEvent.click(page.getByRole("button", { name: NOTE_REMOVE, exact: true }));
  await expect.element(count).not.toBeInTheDocument();
});
