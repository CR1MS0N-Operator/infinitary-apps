import { join } from "node:path";
import type { CutOff } from "@shared/authFailure";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import type { QuotaSnapshotView } from "@shared/quota";
import { afterEach, describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { type AccountBackend, statusFromHealth } from "../accounts/accountBackend";
import type { CredentialHealth } from "../accounts/credentialHealth";
import { claudeAvailableModels } from "../claude/claudeModels";
import { resetStoreLeasesForTest } from "../claude/claudeStoreLease";
import { AccountVault } from "../pi/accountVault";
import { accountKey } from "../placed/placedAccounts";
import { AccountSelector } from "../routing/accountRouter";
import type { AccountDecisionInput } from "../storage/decisionStore";
import { AccountSelectors, SelectionMarks } from "./accountChoice";
import { signInsReport } from "./signInsReport";

// INF-8732 (INF-8661 part 3): one rule chooses an account on every computer.
// Rule: given the same account facts - which accounts are on, signed in,
// pinned, which projects each one's Use on allows, how much allowance each
// reading shows, which cut-off stands on each, when each was last picked and
// which project the task is in, or none - the home's selector over its own vault and the
// home's selector for a computer that runs work, over the report that
// computer would send of that same vault (`signInsReport`), bind the same
// account, offer the same accounts, judge every candidate the same way, keep
// or replace the same account on a resume, and name the same account for
// work that ran out to move to by itself (`runOutTarget`) and for the
// switch card (`roomElsewhere`).
// Each case is a seeded set of two to four Claude accounts; the facts are
// laid on one real vault, and both selectors read it.

const SEED = 0x8732;
const CASES = 150;
const MINUTE = 60_000;
const START = Date.parse("2026-12-03T13:00:00Z");
const DEVICE = "mac-mini-device";
const OPUS = "claude-opus-5-5";

/** A small seeded generator (mulberry32), so every run tries the same cases. */
function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const pick = <T>(next: () => number, items: readonly T[]): T =>
  items[Math.floor(next() * items.length)] as T;

type Facts = {
  enabled: boolean;
  health: "healthy" | "needs_reauth";
  /** Use on's Selected projects; undefined, All projects. */
  useOn?: string[];
  /** The five-hour window's percent left; undefined, no reading for the account. */
  left?: number;
  cutOff?: CutOff;
};

type Case = {
  accounts: Facts[];
  pinned?: number;
  /** Account indexes picked before, oldest first. */
  picked: number[];
  /** The task's project; null, work tied to no project. */
  project: string | null;
};

function caseOf(next: () => number): Case {
  const count = 2 + Math.floor(next() * 3);
  const accounts = Array.from({ length: count }, (): Facts => {
    const roll = next();
    const cutOff: CutOff | undefined =
      roll < 0.12
        ? { class: "no_headroom", resetsAt: START + 60 * MINUTE }
        : roll < 0.18
          ? { class: "refused" }
          : roll < 0.24
            ? { class: "signed_out" }
            : undefined;
    const useOn = pick(next, [undefined, undefined, ["acme"], ["home"], ["acme", "home"]] as const);
    const left = pick(next, [0, 5, 20, 55, 90, 100, undefined] as const);
    return {
      enabled: next() < 0.85,
      health: next() < 0.9 ? "healthy" : "needs_reauth",
      ...(useOn ? { useOn: [...useOn] } : {}),
      ...(left !== undefined ? { left } : {}),
      ...(cutOff ? { cutOff } : {}),
    };
  });
  const pinned = next() < 0.3 ? Math.floor(next() * count) : undefined;
  const picked = Array.from({ length: Math.floor(next() * 4) }, () => Math.floor(next() * count));
  const project = pick(next, ["acme", "home", "site", null] as const);
  return { accounts, ...(pinned !== undefined ? { pinned } : {}), picked, project };
}

afterEach(() => resetStoreLeasesForTest());

/** A Claude credential whose health each account's facts name, with no keychain. */
function claudeCredential(healthOf: (accountId: string) => CredentialHealth): AccountBackend {
  return {
    id: "claude",
    authTypes: () => ["oauth"],
    login: async () => {},
    logout: async () => undefined,
    health: async (ref) => healthOf(ref.accountId),
    renew: async () => ({ outcome: "renewed" }),
    status: async (ref) => statusFromHealth(healthOf(ref.accountId)),
    binding: () => ({ via: "default-login" }),
  };
}

const bridge = { prompt: async () => "answer", notify: () => {}, openExternal: async () => {} };

function reading(accountId: string, percentRemaining: number) {
  return {
    provider: "claude",
    label: "Claude",
    accountId,
    status: "ok" as const,
    stale: false,
    windows: [
      {
        id: "five_hour",
        label: "5h",
        percentRemaining,
        resetsAtMs: START + 3 * 60 * MINUTE,
        windowSeconds: 5 * 3600,
      },
    ],
  };
}

/** One case's facts laid on a real vault, read by the home's selector and a computer's. */
async function both(facts: Case, dir: string) {
  let now = START;
  const clock = () => now;
  const health = new Map<string, CredentialHealth>();
  const vault = AccountVault.create(
    { accountsDir: join(dir, "accounts") },
    {
      backends: [
        claudeCredential(
          (accountId) => health.get(accountId) ?? { state: "healthy", authType: "oauth" },
        ),
      ],
      modelsForAccount: ({ providerId }) =>
        providerId === CLAUDE_PROVIDER_ID ? claudeAvailableModels() : [],
      now: clock,
    },
  );
  const ids: string[] = [];
  for (const account of facts.accounts) {
    const added = await vault.add(CLAUDE_PROVIDER_ID, "oauth", bridge);
    ids.push(added.id);
    health.set(
      added.id,
      account.health === "healthy"
        ? {
            state: "healthy",
            authType: "oauth",
            stamp: { login: `login-${added.id}`, written: "file:1", client: "2.1.234" },
          }
        : { state: "needs_reauth", reason: "expired" },
    );
  }
  facts.accounts.forEach((account, index) => {
    const id = ids[index] as string;
    if (!account.enabled) vault.setEnabled(id, false);
    if (account.cutOff) vault.noteCutOff(id, account.cutOff);
    if (account.useOn) vault.setUseOn(id, account.useOn);
  });
  for (const id of ids) await vault.status(id, { refresh: true });
  if (facts.pinned !== undefined) vault.setPin(CLAUDE_PROVIDER_ID, ids[facts.pinned] ?? null);
  const marks = new SelectionMarks(clock);
  for (const index of facts.picked) {
    now += MINUTE;
    const id = ids[index] as string;
    vault.markSelected(id);
    marks.mark(accountKey(DEVICE, id));
  }
  now += MINUTE;
  const allowance: QuotaSnapshotView = {
    generatedAt: new Date(now).toISOString(),
    fetchedAt: now,
    providers: facts.accounts.flatMap((account, index) =>
      account.left === undefined ? [] : [reading(ids[index] as string, account.left)],
    ),
  } as QuotaSnapshotView;
  const report = await signInsReport({ vault, providers: () => [], allowance: () => allowance });
  const recorded: AccountDecisionInput[] = [];
  const decisions = {
    recordAccount: (input: AccountDecisionInput) => recorded.push(input),
    // A resume whose account no longer serves picks again for the model the task routed to.
    latestRouting: () => ({ provider: CLAUDE_PROVIDER_ID, model: OPUS }) as never,
  };
  const projectOf = () => facts.project;
  const home = new AccountSelector({
    pool: vault,
    quota: { latest: () => allowance },
    accountModels: () => vault.availableModelsByAccount(),
    flagshipAccountId: () => null,
    decisions,
    now: clock,
    projectOf,
  });
  const selectors = new AccountSelectors({
    home,
    said: () => report,
    projectOf,
    decisions,
    marks,
    now: clock,
  });
  return { ids, home, there: selectors.at(DEVICE), recorded };
}

/** A candidate's verdict in a word: the reason a withheld one names differs in text by computer. */
const verdict = (status: string) => status.replace(/ \(.*\)$/, "");

describe("one account rule on every computer", () => {
  it("binds, offers and judges alike on the home and on a computer in reach, from the same facts", async () => {
    const next = random(SEED);
    for (let index = 0; index < CASES; index += 1) {
      const facts = caseOf(next);
      const at = await both(facts, scratchDir(`account-choice-${index}-`));
      const label = JSON.stringify(facts);
      expect(at.there.crewAccount(CLAUDE_PROVIDER_ID, OPUS, undefined, "task"), label).toBe(
        at.home.crewAccount(CLAUDE_PROVIDER_ID, OPUS, undefined, "task"),
      );
      for (const id of at.ids) {
        expect(at.there.offers(id, "task"), `${label} offers ${id}`).toBe(
          at.home.offers(id, "task"),
        );
        expect(
          at.there.runOutTarget(CLAUDE_PROVIDER_ID, id, OPUS, facts.project),
          `${label} runs out of ${id}`,
        ).toBe(at.home.runOutTarget(CLAUDE_PROVIDER_ID, id, OPUS, facts.project));
        expect(
          at.there.roomElsewhere(CLAUDE_PROVIDER_ID, id, facts.project),
          `${label} switches off ${id}`,
        ).toBe(at.home.roomElsewhere(CLAUDE_PROVIDER_ID, id, facts.project));
        const resumed = async (selector: AccountSelector) => {
          const { accountId, changed } = await selector.reselectForResume("task", id, {
            provider: CLAUDE_PROVIDER_ID,
            id: OPUS,
          });
          return { accountId, changed };
        };
        expect(await resumed(at.there), `${label} resumes on ${id}`).toEqual(
          await resumed(at.home),
        );
      }
      (await at.home.pickForSpawn("task", CLAUDE_PROVIDER_ID, { model: OPUS })).record();
      const recordedHere = at.recorded.length;
      (await at.there.pickForSpawn("task", CLAUDE_PROVIDER_ID, { model: OPUS })).record();
      // A pick Use on leaves no account to weigh records nothing, on either computer.
      expect(at.recorded.length - recordedHere, label).toBe(recordedHere);
      if (recordedHere === 0) continue;
      const [here, there] = at.recorded;
      if (here?.facts?.kind !== "account-candidates" || there?.facts?.kind !== "account-candidates")
        throw new Error(`Both picks record their comparison: ${label}`);
      const key = (id: string | null) => (id ? accountKey(DEVICE, id) : null);
      expect(there.accountId, label).toBe(key(here.accountId));
      expect(
        there.facts.candidates.map((row) => [row.accountId, verdict(row.status)]),
        label,
      ).toEqual(here.facts.candidates.map((row) => [key(row.accountId), verdict(row.status)]));
      expect(there.facts.computer, label).toBe(DEVICE);
    }
  }, 120_000);
});
