import type { AccountView } from "@shared/accounts";
import type { CustomApiConnectInput, CustomApiView } from "@shared/customApi";
import * as m from "@shared/i18n/messages.generated";
import type { QuotaSnapshotView } from "@shared/quota";
import type { DeviceSignIns } from "@shared/signIns";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { CustomApiForm } from "../../src/renderer/src/accounts/CustomApiForm";
import { ComputerAccountGroups } from "../../src/renderer/src/settings/DeviceSignIns";
import { fakeBridge } from "./bridge";
import { button, shown } from "./devicesTab";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * An allowance reader on a custom connection (docs/custom-api.md, "An
 * allowance reader"), the reader-custom-connections part of the approved hub
 * allowance plan: the reader field sits under the token command, Save shows
 * the whole reader beside the token command it approves, and a reader-only
 * edit asks again and checks no model. Settings shows what the reader read
 * on the connection, with a Reader tag. The field is reached with Tab from
 * the token command's refresh interval and typed into.
 */

const READER = "~/bin/hub-allowance";
const TEAM_READER = "~/bin/hub-allowance --team platform";
const TOKEN_COMMAND = { command: "~/bin/company-token", refreshSeconds: 300 };

/** A team hub saved with a token command and a reader, its one model checked. */
const SAVED: CustomApiView = {
  accountId: "team-hub",
  label: "Team hub",
  baseUrl: "https://hub.example.test/v1",
  mode: "public",
  protocol: "openai-completions",
  keyPresent: false,
  noKey: false,
  headers: [],
  enabled: true,
  allowStorageDefault: false,
  certificates: [],
  tokenCommand: TOKEN_COMMAND,
  allowanceReader: READER,
  models: [{ id: "hub-model", context: 200_000, output: 4096, checked: true, state: "checked" }],
};
const DRAFT: CustomApiView = { ...SAVED, accountId: undefined, draftId: "draft-hub-1" };

const reader = () => document.querySelector<HTMLInputElement>("[data-custom-reader]");
const approval = () => document.querySelector<HTMLElement>("[data-custom-reader-approval] pre");

test("a reader-only edit is typed under the token command, shown whole beside it, and saves with no model check", async () => {
  const bridge = fakeBridge({
    "inf:accounts:custom:profiles": [],
    "inf:accounts:custom:address": { destination: SAVED.baseUrl, network: "public" },
    "inf:accounts:custom:connect": (input: CustomApiConnectInput) => ({
      view: { ...DRAFT, allowanceReader: input.allowanceReader },
      listed: [{ id: "hub-model", context: 200_000, output: 4096 }],
    }),
    "inf:accounts:custom:save": () => ({ ...SAVED, allowanceReader: TEAM_READER }),
    "inf:accounts:custom:cancel": { ok: true },
  });
  Object.defineProperty(window, "infinitary", { configurable: true, value: bridge.api });
  const mount = document.createElement("div");
  document.body.append(mount);
  const root = createRoot(mount);
  let closed = false;
  root.render(
    <CustomApiForm
      original={SAVED}
      onClose={() => {
        closed = true;
        root.render(null);
      }}
    />,
  );
  try {
    await shown(".fm-custom-body");
    expect(reader()?.value).toBe(READER);
    expect(approval()?.textContent).toBe(READER);

    // Section: from the refresh interval, Tab reaches the reader; the person types a new one.
    document.querySelector<HTMLInputElement>('input[type="number"]')?.focus();
    await userEvent.keyboard("{Tab}");
    expect(document.activeElement).toBe(reader());
    await userEvent.keyboard("{Control>}a{/Control}{Meta>}a{/Meta}");
    await userEvent.keyboard(TEAM_READER);
    expect(approval()?.textContent).toBe(TEAM_READER);
    // The model's check still stands.
    expect(
      mount.querySelector('[data-custom-model-row="hub-model"]')?.getAttribute("data-state"),
    ).toBe("ok");

    // Section: Save sends the reader with the token command and checks no model.
    await userEvent.click(button(mount, "Save"));
    await expect.poll(() => closed).toBe(true);
    const [sent] = bridge.requests("inf:accounts:custom:connect")[0] as [CustomApiConnectInput];
    expect(sent.tokenCommand).toEqual(TOKEN_COMMAND);
    expect(sent.allowanceReader).toBe(TEAM_READER);
    expect(bridge.requests("inf:accounts:custom:check")).toEqual([]);
    expect(bridge.requests("inf:accounts:custom:save")).toEqual([[DRAFT.draftId, false]]);
  } finally {
    root.unmount();
    mount.remove();
  }
});

const ACCOUNT: AccountView = {
  id: "team-hub",
  providerId: "fm-custom-0123456789abcdef",
  kind: "api_key",
  label: "Team hub",
  enabled: true,
  connected: true,
  pinned: false,
  createdAt: Date.now() - 86_400_000,
};

/** What the reader last read: the documented example reading (docs/quota.md). */
const READ: QuotaSnapshotView = {
  generatedAt: new Date().toISOString(),
  fetchedAt: Date.now(),
  providers: [
    {
      provider: ACCOUNT.providerId,
      label: ACCOUNT.label,
      accountId: ACCOUNT.id,
      accountLabel: ACCOUNT.label,
      status: "ok",
      stale: false,
      plan: "Team hub",
      measuredAt: Date.now(),
      windows: [{ id: "seven_day", label: "weekly", percentRemaining: 62 }],
    },
  ],
};

test("a work computer's reader connection shows that computer's reading with a Reader tag at the home", async () => {
  // Saved on the work computer, which reads it there and sends its rows home (docs/custom-api.md).
  const work: DeviceSignIns = {
    deviceId: "work",
    name: "Work computer",
    onThisMac: false,
    reach: "in-reach",
    customApi: true,
    signIns: {
      providers: [],
      accounts: [ACCOUNT],
      quota: READ,
      custom: [SAVED],
      forges: { signIns: [], hosts: [] },
    },
  };
  const bridge = fakeBridge({
    "inf:devices:shown": { shown: true },
    "inf:devices:sign-ins": [work],
  });
  Object.defineProperty(window, "infinitary", { configurable: true, value: bridge.api });
  const mount = document.createElement("div");
  document.body.append(mount);
  const root = createRoot(mount);
  root.render(<ComputerAccountGroups />);
  try {
    const block = await shown('[data-device-sign-ins="work"] [data-custom-account="team-hub"]');
    expect(block.querySelector("[data-reader-tag]")?.textContent).toBe(
      m.settingsSubscriptionsReaderTag(),
    );
    expect(block.querySelector("[data-custom-allowance]")?.textContent).toContain("62%");
  } finally {
    root.unmount();
    mount.remove();
  }
});

test("Settings shows a reader connection's reading with a Reader tag, and none without a reader", async () => {
  let saved: CustomApiView = SAVED;
  const bridge = fakeBridge(freshHome());
  bridge.answer("inf:accounts:custom:list", () => [saved]);
  bridge.answer("inf:accounts:list", [ACCOUNT]);
  bridge.answer("inf:quota:snapshot", READ);
  bridge.answer("inf:quota:opened", null);
  await openSize();
  await openWindow(bridge);
  await userEvent.click(page.getByRole("button", { name: "Settings", exact: true }));
  await userEvent.click(page.getByRole("tab", { name: "Intelligence", exact: true }));
  const block = await shown(`[data-custom-account="${ACCOUNT.id}"]`);

  expect(block.querySelector("[data-reader-tag]")?.textContent).toBe(
    m.settingsSubscriptionsReaderTag(),
  );
  await expect
    .poll(() => block.querySelector("[data-custom-allowance]")?.textContent ?? "")
    .toContain("62%");

  // Without a reader the connection shows no reading, as before, from the
  // section's next read of its connections.
  const { allowanceReader: _reader, ...without } = SAVED;
  saved = without;
  await expect
    .poll(() => document.querySelector(`[data-custom-account="${ACCOUNT.id}"] [data-reader-tag]`), {
      timeout: 8_000,
    })
    .toBeNull();
  expect(document.querySelector("[data-custom-allowance]")).toBeNull();
});
