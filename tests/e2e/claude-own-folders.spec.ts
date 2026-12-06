import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import * as m from "../../src/shared/i18n/messages.generated";
import { CLAUDE_PROVIDER_ID } from "../../src/shared/providers";
import { scratchDir } from "../helpers/scratchDirs";
import { seedAccountRegistry, seedAccountStore } from "./accountFixtures";
import { launchApp } from "./launch";
import {
  claudeHomeWithCredential,
  claudeOwnFolderLogins,
  writeClaudeIdentity,
  writeMockClaudeClient,
} from "./mockClaudeClient";
import { regionShot } from "./pictures";
import { focusOn, pressKey } from "./windowKeys";

/**
 * Two Claude accounts on this computer, each signed in inside a Claude Code
 * folder of its own beside the Terminal's (the captain's claude-folder and
 * claude-meter answers, docs/claude-client.md "Each Claude account's own
 * folder"). Each row names who and which plan from its own folder, each
 * allowance reading is asked with that folder's own login and no other, and
 * the Claude chip still offers another account. Signing the Terminal's own
 * Claude Code in to someone else moves none of them.
 */

/** Each folder's own login, and how much of its session allowance the stand-in says it used. */
const LOGINS = [
  {
    id: "acct_claude_personal",
    email: "alex@example.com",
    plan: "max",
    planWord: "Max",
    token: "e2e-token-personal",
    used: 30,
  },
  {
    id: "acct_claude_work",
    email: "alex@work.example",
    plan: "team",
    planWord: "Team",
    token: "e2e-token-work",
    used: 70,
  },
] as const;

/**
 * The Terminal's own Claude Code login, before and after the person signs it
 * in to another account there. Each reads a different allowance, so a row
 * that took either would show a number no own folder has; neither number is
 * part of any row's own session or weekly number.
 */
const TERMINAL = [
  { token: "e2e-token-terminal-one", email: "sam@example.com", accountUuid: "uuid-sam", used: 11 },
  { token: "e2e-token-terminal-two", email: "kim@example.com", accountUuid: "uuid-kim", used: 63 },
] as const;

/** Anthropic's usage endpoint as the vendor shapes it, answering each login with its own reading. */
async function startUsage() {
  const asked: string[] = [];
  const server = createServer((request, response) => {
    const bearer = (request.headers.authorization ?? "").replace(/^Bearer /, "");
    asked.push(bearer);
    const login = [...LOGINS, ...TERMINAL].find((each) => each.token === bearer);
    if (!login) {
      response.writeHead(401, { "content-type": "application/json" });
      response.end(JSON.stringify({ type: "error" }));
      return;
    }
    const resetsAt = new Date(Date.now() + 3 * 3600 * 1000).toISOString();
    response.writeHead(200, { "content-type": "application/json" });
    response.end(
      JSON.stringify({
        five_hour: { utilization: login.used, resets_at: resetsAt },
        seven_day: { utilization: login.used / 2, resets_at: resetsAt },
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return { server, asked, url: `http://127.0.0.1:${port}/api/oauth/usage` };
}

/** Both accounts in the vault, connected since each Claude account kept its own folder. */
function seedLogins(userDataDir: string): void {
  for (const login of LOGINS) seedAccountStore(userDataDir, CLAUDE_PROVIDER_ID, login.id);
  seedAccountRegistry(
    userDataDir,
    LOGINS.map((login, index) => ({
      id: login.id,
      providerId: CLAUDE_PROVIDER_ID,
      kind: "subscription_oauth",
      label: login.email,
      enabled: true,
      createdAt: Date.parse("2026-11-01T00:00:00Z") + index,
    })),
  );
}

const FOLDER_LOGINS = LOGINS.map((login) => ({
  ...login,
  accountUuid: `uuid-${login.id}`,
  accessToken: login.token,
}));

/** Each row's email, plan word, session allowance left, and which login it says it uses. */
async function expectOwnRows(page: Page): Promise<void> {
  for (const login of LOGINS) {
    const row = page.locator(`[data-account-row="${login.id}"]`);
    await expect(row).toContainText(login.email);
    await expect(row).toContainText(login.planWord);
    await expect(row).toContainText(`${100 - login.used}%`);
    await expect(row).toContainText(m.settingsSubscriptionsClaudeOwnLogin());
    for (const terminal of TERMINAL) {
      await expect(row).not.toContainText(terminal.email);
      await expect(row).not.toContainText(`${100 - terminal.used}%`);
    }
  }
}

test("two Claude accounts each read who, which plan and how much is left from their own folder", async () => {
  const usage = await startUsage();
  const userDataDir = scratchDir("infinitary-e2e-");
  seedLogins(userDataDir);
  try {
    const app = await launchApp({
      userDataDir,
      prepareHome: claudeOwnFolderLogins(userDataDir, FOLDER_LOGINS),
      env: {
        INFINITARY_CLAUDE_CLI: writeMockClaudeClient(join(userDataDir, "bin")),
        INFINITARY_CLAUDE_USAGE_URL: usage.url,
      },
    });
    try {
      const { page } = app;
      await page.getByRole("button", { name: "Settings", exact: true }).click();
      await page.getByRole("tab", { name: "Intelligence" }).click();
      for (const login of LOGINS) {
        const row = page.locator(`[data-account-row="${login.id}"]`);
        await expect(row).toContainText(login.email);
        await expect(row).toContainText(login.planWord);
        // The row shows what is left of the session allowance.
        await expect(row).toContainText(`${100 - login.used}%`);
      }
      expect(new Set(usage.asked)).toEqual(new Set(LOGINS.map((login) => login.token)));
      await expect(
        page.locator(`[data-connect-provider="${CLAUDE_PROVIDER_ID}"]`).first(),
      ).toBeEnabled();
    } finally {
      await app.close();
    }
  } finally {
    usage.server.close();
  }
});

test("signing the Terminal's Claude Code in to another account changes no account's own row", async () => {
  const usage = await startUsage();
  const userDataDir = scratchDir("infinitary-e2e-");
  seedLogins(userDataDir);
  const [before, after] = TERMINAL;
  const [personal] = LOGINS;
  try {
    const app = await launchApp({
      userDataDir,
      // The person also uses Claude Code in the Terminal, signed in as someone else.
      prepareHome: claudeOwnFolderLogins(userDataDir, FOLDER_LOGINS, {
        ...before,
        accessToken: before.token,
      }),
      env: {
        INFINITARY_CLAUDE_CLI: writeMockClaudeClient(join(userDataDir, "bin")),
        INFINITARY_CLAUDE_USAGE_URL: usage.url,
      },
    });
    try {
      const { page } = app;
      await page.getByRole("button", { name: "Settings", exact: true }).click();
      await page.getByRole("tab", { name: "Intelligence" }).click();
      await expectOwnRows(page);

      // The person signs the Terminal's Claude Code in to another account.
      claudeHomeWithCredential(after.token, 4_000_000_000_000)(app.homeDir);
      writeClaudeIdentity(app.homeDir, after.accountUuid, after.email);
      const asked = usage.asked.length;
      const refresh = page.getByRole("button", { name: "Refresh", exact: true });
      await focusOn(refresh);
      await pressKey(refresh, "Enter");
      // A new reading of both folders came in after the change.
      await expect
        .poll(() => new Set(usage.asked.slice(asked)))
        .toEqual(new Set(LOGINS.map((login) => login.token)));
      await expectOwnRows(page);
      await regionShot(
        page.locator(`[data-account-row="${personal.id}"]`),
        test.info().outputPath("own-row-after-terminal-change.png"),
      );
      // No allowance was ever asked with the Terminal's login, before or after.
      expect(usage.asked.filter((token) => TERMINAL.some((each) => each.token === token))).toEqual(
        [],
      );
    } finally {
      await app.close();
    }
  } finally {
    usage.server.close();
  }
});
