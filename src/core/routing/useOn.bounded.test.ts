import type { AccountView } from "@shared/accounts";
import type { QuotaSnapshotView } from "@shared/quota";
import type { ComputerSignIns } from "@shared/signIns";
import { describe, expect, it } from "vitest";
import { computerSelectors } from "../../../tests/helpers/accountSelectors";
import { Flagship, type FlagshipVaultView } from "../orchestrator/flagship";
import type { ModelRuntime } from "../pi/types";
import { openInMemoryDatabase } from "../storage/db";
import { DecisionStore } from "../storage/decisionStore";
import { type AccountPool, AccountSelector } from "./accountRouter";

/**
 * The captain's account Use on ask (docs/subscriptions-tab.md, "Use on"),
 * as one rule: a task never runs on an account whose Use on leaves out its
 * project, and work tied to no project - the first mate's seat when it
 * moves by itself included - runs only on an account on All projects.
 *
 * A bounded check on the real code: every combination of three accounts'
 * Use on (All projects, one of two projects, or both), their allowance
 * (spent, low, ample), the crew pin, the first mate's account, and work in
 * either project or in none. It reads the functions that choose an account
 * on each path - a spawn, a resume, a run-out move and the switch card's
 * offer (`AccountSelector`), the same on a computer that runs work over
 * what it said of its sign-ins (`AccountSelectors.at`), and the first
 * mate's seat (`Flagship`) - not the
 * sessions that open with their answer, whose own checks are example tests
 * (`crewSessions.reopenUseOn.test.ts`, `signIns.test.ts`).
 */

const ACCOUNTS = ["a", "b", "c"] as const;
const PROJECTS = ["p1", "p2"] as const;
/**
 * Each Use on with the work it may take, typed case by case from the
 * captain's words, never worked out by a rule: All projects takes every
 * project and work tied to none; Selected projects takes only the projects
 * it lists, and never work tied to none.
 */
const USE_ONS: readonly { useOn: readonly string[] | undefined; takes: (string | null)[] }[] = [
  { useOn: undefined, takes: ["p1", "p2", null] },
  { useOn: ["p1"], takes: ["p1"] },
  { useOn: ["p2"], takes: ["p2"] },
  { useOn: ["p1", "p2"], takes: ["p1", "p2"] },
];
const PERCENTS = [0, 30, 80] as const;
const WORK: readonly { task: string; project: string | null }[] = [
  { task: "task-p1", project: "p1" },
  { task: "task-p2", project: "p2" },
  { task: "task-none", project: null },
];

type Case = {
  useOn: Record<string, readonly string[] | undefined>;
  takes: Record<string, (string | null)[]>;
  percent: Record<string, number>;
};

/** Whether the case's table lets `account` take work in `project`. */
const mayServe = (c: Case, account: string, project: string | null) =>
  c.takes[account]?.includes(project) === true;

/** Every combination of the three accounts' Use on and allowance: 64 x 27 cases. */
function* cases(): Generator<Case> {
  for (const u of USE_ONS)
    for (const v of USE_ONS)
      for (const w of USE_ONS)
        for (const x of PERCENTS)
          for (const y of PERCENTS)
            for (const z of PERCENTS)
              yield {
                useOn: { a: u.useOn, b: v.useOn, c: w.useOn },
                takes: { a: u.takes, b: v.takes, c: w.takes },
                percent: { a: x, b: y, c: z },
              };
}

const describeCase = (c: Case, more: string) =>
  `${ACCOUNTS.map((id) => `${id}:${c.useOn[id]?.join("+") ?? "all"}@${c.percent[id]}%`).join(" ")} ${more}`;

const codexSnapshot = (c: Case): QuotaSnapshotView => ({
  generatedAt: "2026-12-03T12:00:00Z",
  fetchedAt: Date.parse("2026-12-03T12:00:00Z"),
  providers: ACCOUNTS.map((id) => ({
    provider: "codex",
    label: "Codex",
    accountId: id,
    accountLabel: id,
    status: "ok" as const,
    stale: false,
    windows: [{ id: "weekly", label: "weekly", percentRemaining: c.percent[id] ?? 0 }],
  })),
});

function selectorPool(c: Case, pinned: string | undefined): AccountPool {
  return {
    list: () =>
      ACCOUNTS.map((id) => ({ id, providerId: "openai-codex", label: id, enabled: true })),
    pinnedAccount: () => pinned,
    connectedSync: () => true,
    withheldReason: () => undefined,
    markSelected: () => {},
    limitedToSync: (accountId) => c.useOn[accountId],
  };
}

describe("an account's Use on, across every bounded case", () => {
  it("binds a task, by spawn, resume, run-out move or the switch card, only to an account its project allows", async () => {
    const decisions = new DecisionStore(openInMemoryDatabase());
    let checked = 0;
    let bound = 0;
    for (const c of cases())
      for (const pinned of [undefined, ...ACCOUNTS])
        for (const flagship of [null, "a"]) {
          const selector = new AccountSelector({
            pool: selectorPool(c, pinned),
            quota: { latest: () => codexSnapshot(c) },
            flagshipAccountId: () => flagship,
            decisions,
            projectOf: (taskId) => WORK.find((work) => work.task === taskId)?.project ?? null,
          });
          for (const { task, project } of WORK) {
            const context = describeCase(c, `pin:${pinned} firstmate:${flagship} ${task}`);
            const spawn = (await selector.pickForSpawn(task, "openai-codex")).accountId;
            if (spawn !== undefined) {
              bound += 1;
              expect(mayServe(c, spawn, project), `spawn ${spawn} ${context}`).toBe(true);
            }
            // And never stricter than the rule: an account the table lets
            // take the work, with allowance left, means a spawn binds one.
            if (ACCOUNTS.some((id) => mayServe(c, id, project) && (c.percent[id] ?? 0) > 0))
              expect(spawn, `spawn bound nothing ${context}`).toBeDefined();
            for (const from of ACCOUNTS) {
              const resumed = (await selector.reselectForResume(task, from)).accountId;
              if (resumed !== undefined)
                expect(mayServe(c, resumed, project), `resume ${resumed} ${context}`).toBe(true);
              const moved = selector.runOutTarget("openai-codex", from, undefined, project);
              if (moved !== undefined)
                expect(mayServe(c, moved, project), `run-out ${moved} ${context}`).toBe(true);
              const offered = selector.roomElsewhere("openai-codex", from, project);
              if (offered !== undefined)
                expect(mayServe(c, offered, project), `card ${offered} ${context}`).toBe(true);
            }
            checked += 1;
          }
        }
    expect(checked).toBe(64 * 27 * 4 * 2 * 3);
    // Not empty: many cases bound an account, so the rule was read on real picks.
    expect(bound).toBeGreaterThan(checked / 2);
  }, 300_000);

  it("keeps a task on a computer that runs work to the accounts there its project allows", async () => {
    const NOW = Date.parse("2026-12-03T12:00:00Z");
    const OPUS = { provider: "anthropic-claude", id: "claude-opus-5-5" };
    const claude = (id: string, useOn: readonly string[] | undefined): AccountView => ({
      id,
      providerId: "anthropic-claude",
      kind: "subscription_oauth",
      label: id,
      enabled: true,
      connected: true,
      pinned: false,
      createdAt: 1,
      claudeLogin: "own-folder",
      ...(useOn ? { useOn: [...useOn] } : {}),
    });
    let checked = 0;
    for (const c of cases()) {
      const signIns: ComputerSignIns = {
        providers: [],
        accounts: ACCOUNTS.map((id) => claude(id, c.useOn[id])),
        quota: {
          generatedAt: new Date(NOW).toISOString(),
          fetchedAt: NOW,
          providers: ACCOUNTS.map((id) => ({
            provider: "claude",
            label: "Claude",
            accountId: id,
            status: "ok" as const,
            stale: false,
            windows: [
              {
                id: "five_hour",
                label: "5h",
                percentRemaining: c.percent[id] ?? 0,
                resetsAtMs: NOW + 3_600_000,
                windowSeconds: 5 * 3600,
              },
            ],
          })),
        },
        served: ACCOUNTS.map((accountId) => ({ accountId, models: [OPUS] })),
      };
      const there = computerSelectors(() => signIns, {
        now: () => NOW,
        projectOf: (taskId) => WORK.find((work) => work.task === taskId)?.project ?? null,
      }).at("mac-mini");
      for (const { task, project } of WORK) {
        const context = describeCase(c, `project:${project}`);
        const picked = there.crewAccount(OPUS.provider, OPUS.id, undefined, task);
        if (picked !== undefined)
          expect(mayServe(c, picked, project), `pick ${picked} ${context}`).toBe(true);
        if (ACCOUNTS.some((id) => mayServe(c, id, project) && (c.percent[id] ?? 0) > 0))
          expect(picked, `pick bound nothing ${context}`).toBeDefined();
        for (const from of ACCOUNTS) {
          const moved = there.runOutTarget(OPUS.provider, from, OPUS.id, project);
          if (moved !== undefined)
            expect(mayServe(c, moved, project), `run-out ${moved} ${context}`).toBe(true);
          const offered = there.roomElsewhere(OPUS.provider, from, project);
          if (offered !== undefined)
            expect(mayServe(c, offered, project), `card ${offered} ${context}`).toBe(true);
          const resumed = (await there.reselectForResume(task, from, OPUS)).accountId;
          if (resumed !== undefined)
            expect(mayServe(c, resumed, project), `resume ${resumed} ${context}`).toBe(true);
        }
        checked += 1;
      }
    }
    expect(checked).toBe(64 * 27 * 3);
  }, 300_000);

  it("never seats the first mate by itself on an account limited to some projects, and keeps the captain's pick", () => {
    let checked = 0;
    for (const c of cases())
      for (const picked of [null, ...ACCOUNTS]) {
        let saved: string | null = picked;
        const accounts = ACCOUNTS.map((id) => ({
          id,
          providerId: "openai-codex",
          label: id,
          enabled: true,
        }));
        const vault: FlagshipVaultView = {
          list: () => accounts,
          get: (accountId) => accounts.find((account) => account.id === accountId),
          connectedSync: () => true,
          servesSync: () => true,
          withheldReason: () => undefined,
          withheldDetail: () => undefined,
          limitedToSync: (accountId) => c.useOn[accountId],
          // A spent allowance stands on an account read at 0%, as `AccountVault.noteReading` holds it.
          cutOff: (accountId) =>
            c.percent[accountId] === 0 ? { class: "no_headroom" as const } : undefined,
          tryAgain: () => false,
          runtimeFor: async () => ({}) as ModelRuntime,
          binding: () => ({ via: "pi-runtime" }),
        };
        const seat = new Flagship({
          vault,
          settings: {
            getFirstmateAccount: () => saved,
            setFirstmateAccount: (accountId) => {
              saved = accountId;
            },
          },
          quota: { latest: () => codexSnapshot(c) },
          baseRuntime: {} as ModelRuntime,
        });
        const context = describeCase(c, `pick:${picked}`);
        const derived = seat.deriveForProvider("openai-codex");
        if (derived !== undefined)
          expect(mayServe(c, derived, null), `derived ${derived} ${context}`).toBe(true);
        for (const from of ACCOUNTS) {
          const sibling = seat.sibling(from)?.id;
          if (sibling !== undefined)
            expect(mayServe(c, sibling, null), `sibling ${sibling} ${context}`).toBe(true);
        }
        const bound = seat.resolveAccountId("openai-codex");
        if (picked !== null) expect(bound, `the captain's pick ${context}`).toBe(picked);
        else if (bound !== undefined)
          expect(mayServe(c, bound, null), `bound by itself ${bound} ${context}`).toBe(true);
        checked += 1;
      }
    expect(checked).toBe(64 * 27 * 4);
  });
});
