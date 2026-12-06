import type { AccountView } from "@shared/accounts";
import type { ProviderView } from "@shared/providers";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import type { SignInView } from "../../src/renderer/src/accounts/signInFlow";
import { useShellStore } from "../../src/renderer/src/app/store";
import { type AccountActions, AccountGroup } from "../../src/renderer/src/settings/AccountGroup";
import { HOME_GROUP } from "../../src/renderer/src/settings/accountArrival";
import { fakeBridge } from "./bridge";
import { shown } from "./devicesTab";

// INF-8749: every card asking to sign in to a model account lands on that
// account's row in this computer's own group, or for a new account on its
// Add account foot: scrolled into view, marked, with focus on its action, and
// its sign-in started once. The mark leaves when focus does.

const CLAUDE: AccountView = {
  id: "claude",
  providerId: "anthropic-claude",
  kind: "subscription_oauth",
  label: "dev@example.com",
  identity: "dev@example.com",
  enabled: true,
  connected: true,
  pinned: false,
  createdAt: 1,
  claudeLogin: "terminal",
};
const CODEX: AccountView = {
  ...CLAUDE,
  id: "codex",
  providerId: "openai-codex",
  label: "Work",
  identity: "work@example.com",
  claudeLogin: undefined,
  connected: false,
  createdAt: 2,
};
const PROVIDERS: ProviderView[] = [
  {
    id: "anthropic-claude",
    name: "Claude",
    tier: "subscription",
    authTypes: ["oauth"],
    connected: true,
    billedPerToken: false,
  },
  {
    id: "openai-codex",
    name: "Codex",
    tier: "subscription",
    authTypes: ["oauth"],
    connected: true,
    billedPerToken: false,
  },
];

function recorded() {
  const signIns: string[] = [];
  const adds: string[] = [];
  const done = () => Promise.resolve();
  const actions: AccountActions = {
    signIn: (account) => {
      signIns.push(account.id);
      return done();
    },
    add: (provider) => {
      adds.push(provider.id);
      return done();
    },
    answer: () => {},
    cancel: () => {},
    close: () => {},
    newCode: done,
    rename: done,
    setEnabled: done,
    pin: done,
    keepGoing: done,
    remove: done,
    savedReset: () => {},
    savedResets: () => {},
    offerUseOn: () => ({ projects: [], onSave: done }),
    checkReader: () => Promise.reject(new Error("no allowance reader in a landing")),
    saveReader: done,
  };
  return { actions, signIns, adds };
}

function mountGroup(actions: AccountActions) {
  const mount = document.createElement("div");
  document.body.append(mount);
  const root = createRoot(mount);
  const draw = (flows: SignInView[], busyAccountId: string | null = null) =>
    root.render(
      <AccountGroup
        group={HOME_GROUP}
        accounts={[CODEX, CLAUDE]}
        providers={PROVIDERS}
        quotaRow={() => undefined}
        flows={flows}
        busyProviderId={null}
        busyAccountId={busyAccountId}
        actions={actions}
        foot={{ providers: PROVIDERS }}
      />,
    );
  draw([]);
  return {
    mount,
    draw,
    close: () => {
      root.unmount();
      mount.remove();
      useShellStore.setState({ accountArrival: null });
    },
  };
}

test("a card's Sign in lands on this computer's row: marked, focused, started once, and unmarked when focus leaves", async () => {
  const bridge = fakeBridge({});
  Object.defineProperty(window, "infinitary", { configurable: true, value: bridge.api });
  const { actions, signIns } = recorded();
  const { mount, close } = mountGroup(actions);
  try {
    // The same order as every computer: the providers' order, then age.
    await shown('[data-account-row="claude"]');
    expect(
      [...mount.querySelectorAll("[data-account-row]")].map((row) =>
        row.getAttribute("data-account-row"),
      ),
    ).toEqual(["claude", "codex"]);
    useShellStore.setState({ accountArrival: { group: HOME_GROUP, accountId: "claude" } });
    const row = await shown('[data-account-row="claude"]');
    const marked = await shown(
      '[data-account-row="claude"] [data-arrived], [data-account-row="claude"][data-arrived]',
    );
    expect(row.contains(marked) || row === marked).toBe(true);
    await expect.poll(() => row.contains(document.activeElement)).toBe(true);
    await expect.poll(() => signIns).toEqual(["claude"]);
    expect(useShellStore.getState().accountArrival).toBeNull();
    // Focus dropping to nowhere, as when the started sign-in turns its button pending, keeps the mark.
    (document.activeElement as HTMLElement | null)?.blur();
    await new Promise(requestAnimationFrame);
    expect(mount.querySelector("[data-arrived]")).not.toBeNull();
    // The person moving on clears it.
    row.querySelector<HTMLElement>("button")?.focus();
    await userEvent.tab();
    await userEvent.tab();
    await userEvent.tab();
    await expect.poll(() => mount.querySelector("[data-arrived]")).toBeNull();
    expect(signIns).toEqual(["claude"]);
  } finally {
    close();
  }
});

test("a card's Sign in for a new account lands on the Add account foot and starts it there", async () => {
  const bridge = fakeBridge({});
  Object.defineProperty(window, "infinitary", { configurable: true, value: bridge.api });
  const { actions, adds, signIns } = recorded();
  const { mount, close } = mountGroup(actions);
  try {
    await shown("[data-account-row]");
    useShellStore.setState({
      accountArrival: { group: HOME_GROUP, providerId: "anthropic-claude" },
    });
    const foot = await shown(".fm-subs-add[data-arrived]");
    await expect.poll(() => foot.contains(document.activeElement)).toBe(true);
    await expect.poll(() => adds).toEqual(["anthropic-claude"]);
    expect(signIns).toEqual([]);
    expect(mount.querySelectorAll("[data-arrived]")).toHaveLength(1);
  } finally {
    close();
  }
});

test("once the started sign-in's step shows, focus moves to its first control, and a new account's lands on its own chip", async () => {
  const bridge = fakeBridge({});
  Object.defineProperty(window, "infinitary", { configurable: true, value: bridge.api });
  const { actions, signIns, adds } = recorded();
  const { mount, draw, close } = mountGroup(actions);
  try {
    await shown('[data-account-row="codex"]');
    useShellStore.setState({ accountArrival: { group: HOME_GROUP, accountId: "codex" } });
    await expect.poll(() => signIns).toEqual(["codex"]);
    // The pressed button turns pending and drops focus; then the step shows.
    (document.activeElement as HTMLElement | null)?.blur();
    draw([{ key: "codex:1", providerId: "openai-codex", accountId: "codex" }]);
    const step = await shown('[data-sign-in-step="openai-codex"]');
    await expect.poll(() => step.contains(document.activeElement)).toBe(true);
    expect(mount.querySelector("[data-arrived]")).not.toBeNull();
    draw([]);
    // A new account lands on its own provider's chip, not the first one.
    (document.activeElement as HTMLElement | null)?.blur();
    useShellStore.setState({ accountArrival: { group: HOME_GROUP, providerId: "openai-codex" } });
    await expect.poll(() => adds).toEqual(["openai-codex"]);
    await expect
      .poll(() => document.activeElement?.getAttribute("data-connect-provider"))
      .toBe("openai-codex");
  } finally {
    close();
  }
});

test("focus the landing fell back to while Sign in is pending moves to the step when it shows a round trip later", async () => {
  const bridge = fakeBridge({});
  Object.defineProperty(window, "infinitary", { configurable: true, value: bridge.api });
  const { actions, signIns } = recorded();
  const { mount, draw, close } = mountGroup(actions);
  try {
    await shown('[data-account-row="codex"]');
    useShellStore.setState({ accountArrival: { group: HOME_GROUP, accountId: "codex" } });
    const row = await shown('[data-account-row="codex"]');
    await expect.poll(() => signIns).toEqual(["codex"]);
    // Pressing Sign in marks the account busy at once: the button turns pending and focus falls back inside the row.
    draw([], "codex");
    await expect.poll(() => row.querySelector('[aria-busy="true"]')).not.toBeNull();
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    expect(row.contains(document.activeElement)).toBe(true);
    // The step arrives a round trip later.
    draw([{ key: "codex:1", providerId: "openai-codex", accountId: "codex" }], "codex");
    const step = await shown('[data-sign-in-step="openai-codex"]');
    await expect.poll(() => step.contains(document.activeElement)).toBe(true);
    expect(mount.querySelector("[data-arrived]")).not.toBeNull();
  } finally {
    close();
  }
});
