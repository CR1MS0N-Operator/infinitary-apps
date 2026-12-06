import { expect, test } from "@playwright/test";
import { launchApp } from "./launch";
import { commandSearch, runFromSearch } from "./windowKeys";

/**
 * Point at element (docs/element-picking.md): the command freezes the
 * desktop, the keyboard crosshair captures an element of the app's own
 * window - resolved through its own accessibility tree - and the capture
 * lands as the composer's chips: the structured block the agent reads and
 * the frozen-frame crop. Escape leaves nothing.
 */
test("Point at element captures an element of the app's own window into the composer", async () => {
  const app = await launchApp({ withMockProvider: true });
  /**
   * The picker's overlay windows, by the data URL each one loads. A window on
   * its way out refuses every read, so each one is tried and stepped over.
   */
  const overlayWindows = () =>
    app.app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().flatMap((win) => {
        try {
          if (win.isDestroyed() || win.webContents.isDestroyed()) return [];
          const url = win.webContents.getURL();
          return url.startsWith("data:") ? [{ id: win.id, url: url.slice(0, 24) }] : [];
        } catch {
          return [];
        }
      }),
    );
  const overlayCount = async () => (await overlayWindows()).length;
  /**
   * One key as the overlay's own window hears it. The picker listens to the
   * window's input, before any page sees it, so the key goes through the
   * window rather than the page's debugger.
   */
  const sendKeyToOverlay = (keyCode: string) =>
    app.app.evaluate(({ BrowserWindow }, code) => {
      for (const win of BrowserWindow.getAllWindows()) {
        try {
          if (win.isDestroyed() || win.webContents.isDestroyed()) continue;
          if (!win.webContents.getURL().startsWith("data:")) continue;
          win.webContents.focus();
          win.webContents.sendInputEvent({ type: "keyDown", keyCode: code });
          win.webContents.sendInputEvent({ type: "keyUp", keyCode: code });
          return true;
        } catch {}
      }
      return false;
    }, keyCode);
  const pressOnOverlay = async (keyCode: string): Promise<void> => {
    await expect
      .poll(() => sendKeyToOverlay(keyCode), { timeout: 10_000 })
      .toBe(true)
      .catch(async () => {
        throw new Error(
          `The pick's overlay window did not take ${keyCode}; the windows open were ${JSON.stringify(await overlayWindows())}`,
        );
      });
  };
  try {
    const { page } = app;
    await expect(page.getByRole("textbox", { name: "Task prompt" })).toBeVisible();

    // Escape cancels the pick with nothing captured.
    await runFromSearch(app.app, page, "elements.point");
    await expect.poll(overlayCount).toBeGreaterThan(0);
    await pressOnOverlay("Escape");
    await expect.poll(overlayCount, { timeout: 15_000 }).toBe(0);
    await expect(page.locator("[data-voice-input-paste]")).toHaveCount(0);
    await expect(page.locator("[data-voice-input-attachment]")).toHaveCount(0);

    // The keyboard crosshair captures with Enter: the pick resolves through
    // the window's own accessibility tree or falls back to the region, and
    // the composer gains the chips either way.
    await runFromSearch(app.app, page, "elements.point");
    await expect.poll(overlayCount).toBeGreaterThan(0);
    await pressOnOverlay("Right");
    await pressOnOverlay("Down");
    await pressOnOverlay("Enter");
    await expect.poll(overlayCount, { timeout: 15_000 }).toBe(0);

    // The block the agent reads and the capture's picture sit in the
    // composer. The chip is found by the place it holds, and the spec reads
    // the box line the block always carries rather than retyping its words.
    const chip = page.locator("[data-voice-input-paste]").first();
    await expect(chip).toBeVisible();
    expect(await chip.textContent()).toMatch(/screen box: -?\d+,-?\d+ \d+×\d+/);
    await expect(page.locator("[data-voice-input-attachment]").first()).toBeVisible();
    await expect(commandSearch(page).dialog).toHaveCount(0);
  } finally {
    await app.close();
  }
});
