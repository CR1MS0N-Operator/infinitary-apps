import { expect, test } from "@playwright/test";
import * as m from "@shared/i18n/messages.generated";
import { waitForFirstmateIdle } from "./crew";
import { launchApp } from "./launch";
import { promptInput } from "./prompt";
import { feedLine } from "./rails";
import { runFromSearch } from "./windowKeys";

/**
 * Starting a new conversation by hand (docs/keyboard.md): command search's
 * Start a new conversation asks the first mate for a fresh conversation.
 * At an idle boundary it rotates cleanly, as the idle check does: the old
 * transcript stays and the feed says a new conversation started with recent
 * context. The app_change action `firstmate-new-conversation` sends the
 * same request, which its catalog unit test holds.
 * Data: the mock provider and a throwaway data folder; the first question
 * gives the first mate a conversation to rotate away from.
 * Completion: the feed's line for the rotation, after the command ran.
 * Platform: any desktop, driven by the window's own key.
 * Shared resources: none.
 */
test("command search starts a new first-mate conversation", async () => {
  const app = await launchApp({ withMockProvider: true });
  try {
    const { app: electronApp, page } = app;
    const input = promptInput(page);
    await input.fill("A first question");
    await input.press("Enter");
    await waitForFirstmateIdle(page);

    await runFromSearch(electronApp, page, "firstmate.new-conversation");
    await expect(feedLine(page, m.feedFirstmateFreshConversation())).toBeVisible({
      timeout: 30_000,
    });
  } finally {
    await app.close();
  }
});
