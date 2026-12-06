import { expect, test } from "@playwright/test";
import { seatSiblingLine } from "../../src/core/orchestrator/firstmateSeat";
import { firstmatePauseTitle } from "../../src/core/orchestrator/hostCards";
import { claudeSeatRequests, launchClaudeSeat, type OtherClaudeSeat, say } from "./claudeSeat";
import type { LaunchedApp } from "./launch";
import {
  ANSWER_PROMPT_MARKER,
  MOCK_ANSWER_TITLE,
  type MockProviderServer,
  startMockProvider,
} from "./mockProvider";
import { failureLines, feedLine } from "./rails";

/**
 * The Firstmate's Claude account runs out while a second Claude account has
 * room (INF-8296's approved plan: "First mate and crew" move by themselves
 * when an account actually runs out). The real client meets a spent plan on
 * the first account; the seat moves to the other one with no card, says so
 * in the feed, and the captain's waiting words are answered there now,
 * hours before the spent account's reset.
 */

// Less room than the seat's own account, so the seat starts there and
// this is the one it moves to.
const OTHER: OtherClaudeSeat = {
  id: "acct_claude_seat_two",
  email: "mate@example.com",
  percentRemaining: 40,
};

let launched: LaunchedApp | undefined;
let mockProvider: MockProviderServer | undefined;

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
  await mockProvider?.close();
  mockProvider = undefined;
});

/** Every Firstmate request the Claude client made whose latest user message carries `words`. */
function tried(mock: MockProviderServer, words: string): number {
  return claudeSeatRequests(mock).filter((body) => {
    const tail = body.slice(body.lastIndexOf('"role":"user"'));
    return tail.includes(words) && !tail.includes('"tool_use_id"');
  }).length;
}

/** A line that starts with `words`: the part of it the spec can compose. */
function startingWith(words: string): RegExp {
  return new RegExp(`^${words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`);
}

test("a spent Claude account moves the first mate to the other Claude account, which answers the waiting words at once", async () => {
  const mock = await startMockProvider();
  mockProvider = mock;
  launched = await launchClaudeSeat({ mockProvider: mock, otherClaude: OTHER });
  const { page } = launched;
  // Only the next request meets the spent plan: the other account serves.
  mock.cutClaudeSeat({ class: "no_headroom", resetsAt: Date.now() + 2 * 3600_000, once: true });
  const words = `plot the tide ${ANSWER_PROMPT_MARKER}`;
  await say(page, words);

  // The other account answers the words the spent one could not, now.
  const titles = () =>
    page.evaluate(async () => (await window.infinitary.cards.list()).map((card) => card.title));
  await expect.poll(titles, { timeout: 60_000 }).toContain(MOCK_ANSWER_TITLE);
  expect(tried(mock, words)).toBe(2);
  await expect(feedLine(page, startingWith(seatSiblingLine(OTHER.email, "")))).toBeVisible({
    timeout: 20_000,
  });
  // A move on its own side, not a pause: no card asks, nothing failed.
  expect(await titles()).not.toContain(firstmatePauseTitle("no_headroom", "Claude"));
  await expect(failureLines(page)).toHaveCount(0);
  expect(await page.evaluate(() => window.infinitary.settings.getFirstmateModel())).toMatchObject({
    provider: "anthropic-claude",
  });
  await page.screenshot({ path: test.info().outputPath("claude-seat-runout-moved.png") });
});
