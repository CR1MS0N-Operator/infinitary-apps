import type { InvokeResponse } from "@shared/ipc";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";
import { answerStack } from "./stack";
import { openSize, openWindow } from "./window";

/**
 * The card list's ↓ and ↑ go round past either end (INF-9442: the list on the
 * main stage cycles instead of dead-ending, under the arrows and under any
 * key a person gave Move down or Move up, such as Vim's j and k, which press
 * them): ↑ on the first row lights the last, ↓ on the last lights the first,
 * and the list scrolls to show the row it lit.
 */

const TITLES = [
  "Approve the outline for the setup guide",
  "Which payment methods should the first release take?",
  "Ship the rate limit fix today?",
  "Publish the search speed measurements?",
  "The docs site is updated",
  "Pick the release window",
  "Compare the two launch plans",
  "Merge the login timeout fix?",
  "The weekly report is ready",
  "Renew the signing certificate this month?",
  "Choose a name for the new panel",
  "The flaky upload test is fixed",
  "Move the nightly backup to 2 AM?",
  "The onboarding emails are drafted",
];

const listbox = () =>
  document.querySelector<HTMLElement>('[data-card-list-resting] [role="listbox"]');

const litRow = () => listbox()?.querySelector<HTMLElement>('[role="option"][aria-selected="true"]');

const litTitle = () => litRow()?.querySelector("[data-list-row-title]")?.textContent;

/** Whether the lit row lies wholly inside the list's scrolled box. */
function litInView(): boolean {
  const list = listbox()?.getBoundingClientRect();
  const row = litRow()?.getBoundingClientRect();
  if (!list || !row) return false;
  return row.top >= list.top - 0.5 && row.bottom <= list.bottom + 0.5;
}

test("the card list's ↓ and ↑ go round past either end", async () => {
  const seeded = subscribed(await seededHome({ titles: TITLES }));
  const prefs = seeded["inf:shell:preferences"] as InvokeResponse<"inf:shell:preferences">;
  const home = {
    ...seeded,
    "inf:shell:preferences": {
      ...prefs,
      appearance: { ...prefs.appearance, cardView: "list" as const },
    },
  };
  const bridge = fakeBridge(home);
  answerStack(bridge, home);
  await openSize();
  await openWindow(bridge);
  await expect
    .poll(() => listbox()?.querySelectorAll('[role="option"]').length)
    .toBe(TITLES.length);
  const list = listbox();
  if (!list) throw new Error("The window drew no resting card list");
  expect(list.scrollHeight, "the list holds more rows than it shows").toBeGreaterThan(
    list.clientHeight,
  );
  list.focus();
  await expect.poll(litTitle).toBe(TITLES[0]);

  // Section: ↑ on the first row lights the last, scrolled into view.
  await userEvent.keyboard("{ArrowUp}");
  await expect.poll(litTitle).toBe(TITLES.at(-1));
  await expect.poll(litInView).toBe(true);

  // Section: ↓ on the last row lights the first, scrolled into view.
  await userEvent.keyboard("{ArrowDown}");
  await expect.poll(litTitle).toBe(TITLES[0]);
  await expect.poll(litInView).toBe(true);

  expect([...new Set(bridge.unanswered)]).toEqual([]);
});
