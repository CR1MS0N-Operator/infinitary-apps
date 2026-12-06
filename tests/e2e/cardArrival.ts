import type { ElectronApplication, Locator, Page } from "@playwright/test";

/**
 * Returns once no card on the window's stage is still arriving: nothing is
 * leaving, the shown entry has drawn (an unready one is `inert`), and the
 * shown entry, the cards peeking behind it and the card's height have
 * stopped moving, then two frames more. A card refuses its commands until
 * its incoming move ends (`cardReadyForCommands`, docs/keyboard.md, "Choices
 * ... wait until the selected card has drawn and finished its incoming
 * move"), and a key pressed before then does nothing, so every journey key
 * waits here first (`pressWindowKey`, `pressKey`, the keyboard of each page
 * `launchApp` opens, and every `locator.press`). A window with no card layer, such as Settings or
 * a launch without the shell, has nothing arriving, and neither has a page
 * that is not the app's own, such as a task's browser page, whose frames a
 * hidden window may never draw.
 *
 * A paused move counts as at rest, as in `stageAtRest`: a journey that holds
 * a move to press a key during it presses with `whileArriving` instead.
 */
export async function cardArrived(page: Page): Promise<void> {
  if (!appPage(page)) return;
  const arrived = await page
    .waitForFunction(
      () => {
        const layer = document.querySelector("[data-card-layer]");
        if (!layer) return "no layer";
        if (layer.querySelector('[data-stage-entry="outgoing"]')) return false;
        if (layer.querySelector('[data-stage-entry="shown"][inert]')) return false;
        const moving = [
          ...layer.querySelectorAll(
            ":is([data-stage-entry], [data-card-peek], [data-card-presentation])",
          ),
        ].some((part) =>
          part.getAnimations().some((animation) => animation.playState === "running"),
        );
        return moving ? false : "at rest";
      },
      undefined,
      { polling: "raf" },
    )
    .catch((error: Error) => {
      // Only a wait that ran out says why; a page closed by the key's own
      // command keeps Playwright's words, which `pressKeyEndingApp` reads.
      if (error.name !== "TimeoutError") throw error;
      throw new Error(
        "A card was still arriving when the journey pressed a key. A journey whose subject is a key during a card's move presses with whileArriving.",
        { cause: error },
      );
    });
  if ((await arrived.jsonValue()) === "no layer") return;
  // Two frames: the first draws the card at rest, and its readiness is
  // published once its moves' finish promises settle, before the second.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
}

function appPage(page: Page): boolean {
  return !page.isClosed() && page.url().startsWith("file:");
}

/** `cardArrived` for each of the app's pages, since a window key goes to the app's window. */
export async function cardsArrived(app: ElectronApplication): Promise<void> {
  for (const page of app.windows()) await cardArrived(page);
}

const waiting = new WeakSet<Page>();

let locatorsWait = false;

/**
 * Makes every `locator.press` wait for `cardArrived` in the locator's page
 * first. Playwright makes a locator wherever a journey asks for one, inside
 * a card's or a panel's frame too, so the wait goes on the class they all
 * share, once per worker.
 */
function locatorPressesWaitForCards(page: Page): void {
  if (locatorsWait) return;
  locatorsWait = true;
  const shared = Object.getPrototypeOf(page.locator(":root")) as Locator;
  const press = shared.press;
  shared.press = async function (this: Locator, ...args: Parameters<Locator["press"]>) {
    await cardArrived(this.page());
    return press.apply(this, args);
  };
}

/**
 * Makes `page.keyboard.press`, `page.keyboard.down` and every
 * `locator.press` wait for `cardArrived` first, so a journey's own key on a
 * card it just brought forward is not refused. `launchApp` calls it for
 * every page of the app it opens; a journey never calls it.
 */
export function keysWaitForCards(page: Page): void {
  locatorPressesWaitForCards(page);
  if (waiting.has(page)) return;
  waiting.add(page);
  const { keyboard } = page;
  const press = keyboard.press.bind(keyboard);
  const down = keyboard.down.bind(keyboard);
  keyboard.press = async (...args: Parameters<typeof press>) => {
    await cardArrived(page);
    return press(...args);
  };
  keyboard.down = async (...args: Parameters<typeof down>) => {
    await cardArrived(page);
    return down(...args);
  };
}
