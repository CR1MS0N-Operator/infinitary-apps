import { expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";
import { answerStack, bodyDrawn, SHOWN_ENTRY } from "./stack";
import { openWindow } from "./window";

/**
 * Issue #628: when a card link is refused (plain http on a private network, or
 * a main-process gate refusal), the card surfaces a short notice naming the
 * address with Copy and Dismiss rather than failing silently to the console.
 */

const TITLE = "The preview is up on the studio PC";
const LAN = { name: "Open on the home network", href: "http://192.168.1.20:8080/" };
const VPN = { name: "Open by its mesh VPN name", href: "http://studio.tail1234.ts.net:8080/" };
const LOCAL = { name: "Open on this computer", href: "http://localhost:5173/" };

const refusedNotice = () =>
  document.querySelector<HTMLElement>(`${SHOWN_ENTRY} [data-card-refused-link]`);
const refusedAddress = () =>
  document.querySelector<HTMLElement>(`${SHOWN_ENTRY} [data-refused-link-address]`);
const copyButton = () =>
  document.querySelector<HTMLButtonElement>(`${SHOWN_ENTRY} [data-refused-link-copy]`);
const dismissButton = () =>
  document.querySelector<HTMLButtonElement>(`${SHOWN_ENTRY} [data-refused-link-dismiss]`);

test("a refused card link shows its address on the card with Copy and Dismiss, and clears when an allowed link opens", async () => {
  const home = subscribed(await seededHome({ title: TITLE, links: [LAN, VPN, LOCAL] }));
  const bridge = fakeBridge(home);
  answerStack(bridge, home);
  bridge.answer("inf:app:open-external", { ok: true });
  await page.viewport(1280, 820);
  await openWindow(bridge);
  await expect.element(page.getByRole("region", { name: TITLE, exact: true })).toBeVisible();
  const bodyFrame = await bodyDrawn(TITLE);

  const frame = page.frameLocator(page.elementLocator(bodyFrame));

  // Section: pressing a private-network http link opens nothing and surfaces the notice.
  await frame.getByRole("link", { name: LAN.name }).click();
  await expect.poll(() => refusedAddress()?.textContent).toBe(LAN.href);
  expect(refusedNotice()?.getAttribute("role")).toBe("status");
  expect(bridge.requests("inf:app:open-external")).toEqual([]);

  // Section: pressing another refused link updates the shown address.
  await frame.getByRole("link", { name: VPN.name }).click();
  await expect.poll(() => refusedAddress()?.textContent).toBe(VPN.href);
  expect(bridge.requests("inf:app:open-external")).toEqual([]);

  // Section: Copy writes the refused address to the clipboard and confirms Copied.
  const written: string[] = [];
  const writeText = vi.spyOn(navigator.clipboard, "writeText").mockImplementation(async (value) => {
    written.push(value);
  });
  try {
    const copy = copyButton();
    if (!copy) throw new Error("The refused-link notice drew no Copy button");
    await userEvent.click(copy);
    await expect.poll(() => written).toEqual([VPN.href]);
    await expect.poll(() => copyButton()?.textContent).toBe("Copied");
  } finally {
    writeText.mockRestore();
  }

  // Section: Dismiss closes the notice.
  const dismiss = dismissButton();
  if (!dismiss) throw new Error("The refused-link notice drew no Dismiss button");
  await userEvent.click(dismiss);
  await expect.poll(() => refusedNotice()).toBeNull();

  // Section: an allowed link opens in the browser and clears an active refusal notice.
  await frame.getByRole("link", { name: LAN.name }).click();
  await expect.poll(() => refusedAddress()?.textContent).toBe(LAN.href);
  await frame.getByRole("link", { name: LOCAL.name }).click();
  await expect.poll(() => bridge.requests("inf:app:open-external")).toEqual([[LOCAL.href]]);
  await expect.poll(() => refusedNotice()).toBeNull();

  // Section: a main-process refusal ({ ok: false, refused: true }) also surfaces the notice.
  bridge.answer("inf:app:open-external", { ok: false, refused: true });
  await frame.getByRole("link", { name: LOCAL.name }).click();
  await expect.poll(() => refusedAddress()?.textContent).toBe(LOCAL.href);
  expect([...new Set(bridge.unanswered)]).toEqual([]);
});
