import { expect, test } from "@playwright/test";
import { launchApp } from "./launch";
import { runFromSearch } from "./windowKeys";

/**
 * Point at element (docs/element-picking.md): the command freezes the
 * desktop, the keyboard crosshair captures an element of the app's own
 * window - resolved through its own accessibility tree - and the capture
 * lands as the composer's chips: the structured block the agent reads and
 * the frozen-frame crop. Escape leaves nothing.
 */
test("Point at element captures an element of the app's own window into the composer", async () => {
  const app = await launchApp({ withMockProvider: true });
  try {
    const { page } = app;
    await expect(page.getByRole("textbox", { name: "Task prompt" })).toBeVisible();

    // Escape cancels the pick with nothing captured.
    await runFromSearch(app.app, page, "elements.point");
    const overlays1 = () =>
      app.app.evaluate(
        ({ BrowserWindow }) =>
          BrowserWindow.getAllWindows().filter((win) =>
            win.webContents.getURL().startsWith("data:"),
          ).length,
      );
    await expect.poll(overlays1).toBeGreaterThan(0);
    const overlay = (await app.app.windows()).find((win) => win.url().startsWith("data:text/html"));
    expect(overlay).toBeTruthy();
    await overlay?.keyboard.press("Escape");
    await expect.poll(overlays1).toBe(0);
    await expect(page.locator("[data-voice-input-paste]")).toHaveCount(0);

    // The keyboard crosshair captures with Enter: the pick resolves through
    // the window's own accessibility tree or falls back to the region, but
    // the composer always gains the chips.
    await runFromSearch(app.app, page, "elements.point");
    await expect.poll(overlays1).toBeGreaterThan(0);
    const overlay2 = (await app.app.windows()).find((win) =>
      win.url().startsWith("data:text/html"),
    );
    await overlay2?.keyboard.press("ArrowRight");
    await overlay2?.keyboard.press("ArrowDown");
    await overlay2?.keyboard.press("Enter");
    await expect.poll(overlays1).toBe(0);

    // The block the agent reads and the capture's picture sit in the composer.
    // The chip is found by its place; its words are the block's own, so the
    // spec reads the box line it always carries rather than retyping them.
    const chip = page.locator("[data-voice-input-paste]").first();
    await expect(chip).toBeVisible();
    expect(await chip.textContent()).toMatch(/screen box: -?\d+,-?\d+ \d+×\d+/);
    await expect(page.locator("[data-voice-input-attachment]").first()).toBeVisible();
  } finally {
    await app.close();
  }
});
