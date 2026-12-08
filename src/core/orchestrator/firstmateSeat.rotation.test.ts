import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as m from "@shared/i18n/messages.generated";
import { describe, expect, it, vi } from "vitest";
import { CLAUDE_SEAT_MODEL, claudeFlagship } from "../../../tests/helpers/claudeFlagship";
import { CODEX_MODEL, notes } from "../../../tests/helpers/firstmateFlagship";
import {
  type FakeSession,
  fakeClockEachTest,
  fakeSession,
  resumeOf,
  setup,
  tick,
} from "../../../tests/helpers/firstmateHarness";
import type { ModelRuntime } from "../pi/types";
import type { SessionBackend, SessionSpec } from "../session/session";
import { Flagship } from "./flagship";
import {
  FIRSTMATE_ANTIGRAVITY_ROTATE_TOKENS,
  FIRSTMATE_IDLE_ROTATE_MS,
  FIRSTMATE_IDLE_ROTATE_TOKENS,
} from "./seat";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeClockEachTest();

const AGY_MODEL = { provider: "google-antigravity", id: "gemini-3-pro" };

function at<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new Error(`expected item at index ${index}`);
  return item;
}

function finishTurn(
  session: FakeSession,
  text: string,
  usage?: { input?: number; cacheRead?: number; cacheWrite?: number; output?: number },
): Promise<void> {
  session.emitTurnEnd(text, usage);
  session.resolveNextPrompt();
  return tick();
}

function singleAccountFlagship(
  account: { id: string; providerId: string; label: string; enabled: boolean },
  via: "claude-login" | "antigravity-login",
) {
  return (store: ConstructorParameters<typeof Flagship>[0]["settings"]) =>
    new Flagship({
      vault: {
        list: (providerId) => (!providerId || providerId === account.providerId ? [account] : []),
        get: (accountId) => (accountId === account.id ? account : undefined),
        connectedSync: () => true,
        servesSync: () => true,
        withheldReason: () => undefined,
        withheldDetail: () => undefined,
        cutOff: () => undefined,
        tryAgain: () => false,
        runtimeFor: async () => {
          throw new Error("no Pi runtime for login-backed seat");
        },
        binding: () => ({ via }),
        pinnedAccount: (providerId) => (providerId === account.providerId ? account.id : undefined),
      },
      settings: store,
      quota: { latest: () => undefined },
      baseRuntime: {} as ModelRuntime,
    });
}

function makeOpener(backend: SessionBackend, model: { provider: string; id: string }) {
  const opened: { session: FakeSession; spec: SessionSpec; file: string }[] = [];
  let counter = 0;
  return {
    opened,
    open: async (spec: SessionSpec) => {
      counter += 1;
      const dir = spec.shape.turns === "rolling" ? spec.shape.record.dir : "";
      mkdirSync(dir, { recursive: true });
      const id = `${backend}-session-${counter}`;
      const file = join(dir, `${id}.jsonl`);
      if (!existsSync(file)) {
        writeFileSync(file, `{"type":"session","id":"${id}"}\n{"marker":"keep-me-${counter}"}\n`);
      }
      const session = fakeSession(model, backend);
      session.sessionId = id;
      session.resume = () =>
        backend === "pi" ? { backend: "pi", sessionFile: file } : { backend, sessionId: id };
      session.recordPath = () => file;
      opened.push({ session, spec, file });
      return session;
    },
  };
}

describe("FirstmateSeat automatic fresh-session rotation", () => {
  it("rotates a Pi session after >= 15 min idle and >= 80k context tokens, keeping the old JSONL and handing over seatDigest", async () => {
    const { opened, open } = makeOpener("pi", CODEX_MODEL);
    const t = setup({
      availableModels: () => [CODEX_MODEL],
      piSeat: open,
    });
    // Other backends' pointers must stay untouched when Pi rotates.
    t.settings.setFirstmateClaudeSession("claude-keep");
    t.settings.setFirstmateAntigravitySession("agy-keep");

    await t.agent.converse("First question");
    expect(opened).toHaveLength(1);
    const first = at(opened, 0);
    await finishTurn(first.session, "First answer.", {
      input: 20_000,
      cacheRead: 50_000,
      cacheWrite: 10_000,
      output: 500,
    });
    expect(first.session.prompts[0]).toContain("[fm-op] context (not the user)");

    // Active burst (< 15 min idle): stays on the same session even at 80k tokens.
    vi.setSystemTime(Date.now() + FIRSTMATE_IDLE_ROTATE_MS - 1_000);
    await t.agent.converse("Quick follow-up");
    expect(opened).toHaveLength(1);
    await finishTurn(first.session, "Quick answer.", {
      input: 10_000,
      cacheRead: FIRSTMATE_IDLE_ROTATE_TOKENS - 10_000,
      output: 200,
    });

    // Idle >= 15 min with >= 80k tokens: rotates to a fresh Pi session.
    vi.setSystemTime(Date.now() + FIRSTMATE_IDLE_ROTATE_MS);
    await t.agent.converse("After a break");
    expect(opened).toHaveLength(2);
    const second = at(opened, 1);

    // Old JSONL stays untouched on disk; resume was cleared only for Pi.
    expect(existsSync(first.file)).toBe(true);
    expect(readFileSync(first.file, "utf8")).toContain("keep-me-1");
    expect(resumeOf(second.spec)).toBeUndefined();
    expect(t.settings.getFirstmateSessionFile()).toBe(second.file);
    expect(t.settings.getFirstmateClaudeSession()).toBe("claude-keep");
    expect(t.settings.getFirstmateAntigravitySession()).toBe("agy-keep");
    expect(first.session.dispose).toHaveBeenCalled();

    // ContextDelivery reset -> full context block + bounded seat-moved digest wake + subtle feed note.
    const freshPrompt = at(second.session.prompts, 0);
    expect(freshPrompt).toContain("[fm-op] context (not the user)");
    expect(freshPrompt).toContain("Your conversation started fresh");
    expect(freshPrompt).toContain("Quick follow-up");
    expect(freshPrompt).toContain("After a break");
    expect(notes(t.events)).toContain(m.feedFirstmateFreshConversation());

    // Immediately following turn on the fresh session does not loop-rotate.
    await finishTurn(second.session, "Fresh answer.", { input: 30_000, output: 100 });
    vi.setSystemTime(Date.now() + FIRSTMATE_IDLE_ROTATE_MS);
    await t.agent.converse("Low context after break");
    expect(opened).toHaveLength(2);
  });

  it("clears tracked context size on context_compacted so a post-fold idle gap does not rotate", async () => {
    const { opened, open } = makeOpener("pi", CODEX_MODEL);
    const t = setup({
      availableModels: () => [CODEX_MODEL],
      piSeat: open,
    });

    await t.agent.converse("Long turn");
    const first = at(opened, 0).session;
    first.emit({ type: "turn_end", taskId: "firstmate", usage: { input: 95_000, output: 300 } });
    first.emit({ type: "context_compacted" });
    first.emit({ type: "turn_closed", text: "Done." });
    first.resolveNextPrompt();
    await tick();

    vi.setSystemTime(Date.now() + FIRSTMATE_IDLE_ROTATE_MS + 60_000);
    await t.agent.converse("Next turn after compaction");
    expect(opened).toHaveLength(1);
  });

  it("rotates a Claude session after >= 15 min idle and >= 80k tokens, clearing only Claude's resume pointer", async () => {
    const { opened, open } = makeOpener("claude", CLAUDE_SEAT_MODEL);
    const t = setup({
      availableModels: () => [CLAUDE_SEAT_MODEL],
      flagship: claudeFlagship(),
      claudeSeat: open,
    });
    t.settings.setFirstmateModel(CLAUDE_SEAT_MODEL);
    t.settings.setFirstmateSessionFile("/tmp/pi-keep.jsonl");
    t.settings.setFirstmateAntigravitySession("agy-keep");

    await t.agent.converse("Claude turn 1");
    expect(opened).toHaveLength(1);
    const first = at(opened, 0);
    await finishTurn(first.session, "Claude reply 1.", {
      input: 5_000,
      cacheRead: 75_000,
      output: 200,
    });

    // Under 15 min: does not rotate.
    vi.setSystemTime(Date.now() + 5 * 60_000);
    await t.agent.converse("Claude turn 2");
    expect(opened).toHaveLength(1);
    await finishTurn(first.session, "Claude reply 2.", {
      input: 5_000,
      cacheRead: 85_000,
      output: 200,
    });

    // After 15 min idle at 90k context: rotates cleanly.
    vi.setSystemTime(Date.now() + FIRSTMATE_IDLE_ROTATE_MS);
    await t.agent.converse("Claude turn 3");
    expect(opened).toHaveLength(2);
    const second = at(opened, 1);

    expect(resumeOf(second.spec)).toBeUndefined();
    expect(existsSync(first.file)).toBe(true);
    expect(t.settings.getFirstmateClaudeSession()).toBe(second.session.sessionId);
    expect(t.settings.getFirstmateSessionFile()).toBe("/tmp/pi-keep.jsonl");
    expect(t.settings.getFirstmateAntigravitySession()).toBe("agy-keep");
    expect(second.session.prompts[0]).toContain("Your conversation started fresh");
    expect(second.session.prompts[0]).toContain("Claude turn 2");
    expect(notes(t.events)).toContain(m.feedFirstmateFreshConversation());
  });

  it("rotates an Antigravity session immediately between turns at >= 100k context_usage, and after >= 15 min idle at >= 80k", async () => {
    const account = {
      id: "agy-acct",
      providerId: "google-antigravity",
      label: "Antigravity",
      enabled: true,
    };
    const { opened, open } = makeOpener("antigravity", AGY_MODEL);
    const t = setup({
      availableModels: () => [AGY_MODEL],
      flagship: singleAccountFlagship(account, "antigravity-login"),
      antigravitySeat: open,
    });
    t.settings.setFirstmateModel(AGY_MODEL);
    t.settings.setFirstmateSessionFile("/tmp/pi-keep.jsonl");
    t.settings.setFirstmateClaudeSession("claude-keep");

    // Turn 1: context_usage is 95k (< 100k). Immediate next turn (< 15 min) must NOT rotate.
    await t.agent.converse("Agy turn 1");
    expect(opened).toHaveLength(1);
    const first = at(opened, 0);
    first.session.emit({ type: "request_started" });
    first.session.emit({ type: "context_usage", tokens: 95_000 });
    // Even if turn_end carries a summed multi-request usage over 100k, context_usage wins.
    await finishTurn(first.session, "Agy reply 1.", { input: 120_000, output: 300 });

    vi.setSystemTime(Date.now() + 60_000);
    await t.agent.converse("Agy turn 2");
    expect(opened).toHaveLength(1);

    // Turn 2: context_usage reaches 100k. Next turn rotates immediately (1s later).
    first.session.emit({ type: "request_started" });
    first.session.emit({
      type: "context_usage",
      tokens: FIRSTMATE_ANTIGRAVITY_ROTATE_TOKENS,
    });
    await finishTurn(first.session, "Agy reply 2.", { input: 40_000, output: 200 });

    vi.setSystemTime(Date.now() + 1_000);
    await t.agent.converse("Agy turn 3");
    expect(opened).toHaveLength(2);
    const second = at(opened, 1);

    expect(resumeOf(second.spec)).toBeUndefined();
    expect(existsSync(first.file)).toBe(true);
    expect(t.settings.getFirstmateAntigravitySession()).toBe(second.session.sessionId);
    expect(t.settings.getFirstmateSessionFile()).toBe("/tmp/pi-keep.jsonl");
    expect(t.settings.getFirstmateClaudeSession()).toBe("claude-keep");
    expect(second.session.prompts[0]).toContain("Your conversation started fresh");
    expect(second.session.prompts[0]).toContain("Agy turn 2");
    expect(notes(t.events)).toContain(m.feedFirstmateFreshConversation());

    // Turn 3 reports 82k (< 100k). After 15 min idle, it rotates via the idle rule too.
    second.session.emit({ type: "request_started" });
    second.session.emit({ type: "context_usage", tokens: 82_000 });
    await finishTurn(second.session, "Agy reply 3.", { input: 82_000, output: 150 });

    vi.setSystemTime(Date.now() + FIRSTMATE_IDLE_ROTATE_MS);
    await t.agent.converse("Agy turn 4");
    expect(opened).toHaveLength(3);
    const third = at(opened, 2);
    expect(resumeOf(third.spec)).toBeUndefined();
    expect(third.session.prompts[0]).toContain("Agy turn 3");
  });

  it("keeps the pending rotation handoff when the fresh open fails and delivers it on retry", async () => {
    const { opened, open } = makeOpener("pi", CODEX_MODEL);
    let failOnce = true;
    const t = setup({
      availableModels: () => [CODEX_MODEL],
      piSeat: async (spec) => {
        if (opened.length === 1 && failOnce) {
          failOnce = false;
          throw new Error("transient open failure");
        }
        return open(spec);
      },
    });

    await t.agent.converse("Before failure");
    expect(opened).toHaveLength(1);
    const first = at(opened, 0);
    await finishTurn(first.session, "First reply.", {
      input: FIRSTMATE_IDLE_ROTATE_TOKENS,
      output: 200,
    });

    // Rotation triggers after >= 15 min idle, but the fresh open fails once.
    vi.setSystemTime(Date.now() + FIRSTMATE_IDLE_ROTATE_MS);
    await t.agent.converse("After break");
    expect(opened).toHaveLength(1);
    expect(t.settings.getFirstmateSessionFile()).toBeNull();
    expect(notes(t.events)).not.toContain(m.feedFirstmateFreshConversation());

    // Retrying opens the fresh session and delivers the preserved seatDigest wake and feed note.
    await t.agent.converse("Retry after break");
    expect(opened).toHaveLength(2);
    const fresh = at(opened, 1);
    expect(resumeOf(fresh.spec)).toBeUndefined();
    const freshPrompt = at(fresh.session.prompts, 0);
    expect(freshPrompt).toContain("[fm-op] context (not the user)");
    expect(freshPrompt).toContain("Your conversation started fresh");
    expect(freshPrompt).toContain("Before failure");
    expect(notes(t.events)).toContain(m.feedFirstmateFreshConversation());
  });
});

describe("FirstmateSeat manual fresh-conversation request", () => {
  it("starts a new conversation at once for an idle seat, keeping the old transcript and handing over the digest", async () => {
    const { opened, open } = makeOpener("pi", CODEX_MODEL);
    const t = setup({
      availableModels: () => [CODEX_MODEL],
      piSeat: open,
    });
    await t.agent.converse("First question");
    const first = at(opened, 0);
    await finishTurn(first.session, "First answer.", { input: 20_000, output: 200 });
    expect(opened).toHaveLength(1);

    await expect(t.agent.startFreshConversation()).resolves.toBe(true);
    await tick();
    expect(opened).toHaveLength(2);
    const second = at(opened, 1);
    expect(existsSync(first.file)).toBe(true);
    expect(readFileSync(first.file, "utf8")).toContain("keep-me-1");
    expect(resumeOf(second.spec)).toBeUndefined();
    expect(t.settings.getFirstmateSessionFile()).toBe(second.file);
    expect(second.session.prompts[0]).toContain("Your conversation started fresh");
    expect(second.session.prompts[0]).toContain("First question");
    expect(notes(t.events)).toContain(m.feedFirstmateFreshConversation());
  });

  it("waits for a running turn to end before rotating, then starts the next one fresh", async () => {
    const { opened, open } = makeOpener("pi", CODEX_MODEL);
    const t = setup({
      availableModels: () => [CODEX_MODEL],
      piSeat: open,
    });
    await t.agent.converse("A running question");
    const first = at(opened, 0);

    // The turn is still running: the request waits for its end, and says so.
    await expect(t.agent.startFreshConversation()).resolves.toBe(false);
    expect(opened).toHaveLength(1);
    expect(notes(t.events)).toContain(m.feedFirstmateNewConversationQueued());

    await finishTurn(first.session, "Its answer.", { input: 10_000, output: 200 });
    await t.agent.converse("The next question");
    expect(opened).toHaveLength(2);
    const second = at(opened, 1);
    expect(resumeOf(second.spec)).toBeUndefined();
    expect(second.session.prompts[0]).toContain("Your conversation started fresh");
  });

  it("drops a request made before any conversation exists instead of rotating the first one away", async () => {
    const { opened, open } = makeOpener("pi", CODEX_MODEL);
    const t = setup({
      availableModels: () => [CODEX_MODEL],
      piSeat: open,
    });

    // Nothing to rotate yet: the request is refused and not remembered.
    await expect(t.agent.startFreshConversation()).resolves.toBe(false);

    await t.agent.converse("First question");
    expect(opened).toHaveLength(1);
    const first = at(opened, 0);
    expect(first.session.prompts[0]).not.toContain("Your conversation started fresh");
    await finishTurn(first.session, "First answer.", { input: 20_000, output: 200 });
    expect(opened).toHaveLength(1);
    expect(notes(t.events)).not.toContain(m.feedFirstmateFreshConversation());
  });

  it("queues a request made while the first attach is in flight, without rotating the new conversation", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const real = makeOpener("pi", CODEX_MODEL);
    const open = async (spec: SessionSpec) => {
      await gate;
      return real.open(spec);
    };
    const t = setup({ availableModels: () => [CODEX_MODEL], piSeat: open });

    const turn = t.agent.converse("First question");
    // The attach is in flight: the request is queued and says so, rather
    // than vanishing for the seconds the open takes.
    await vi.waitFor(async () => {
      await t.agent.startFreshConversation();
      expect(notes(t.events)).toContain(m.feedFirstmateNewConversationQueued());
    });

    release();
    await turn;
    const first = at(real.opened, 0);
    // The first conversation has said nothing yet: it is not rotated away.
    expect(real.opened).toHaveLength(1);
    expect(first.session.prompts[0]).not.toContain("Your conversation started fresh");
    await finishTurn(first.session, "First answer.", { input: 10_000, output: 200 });

    // The queued request is honored at the next admission.
    await t.agent.converse("The next question");
    expect(real.opened).toHaveLength(2);
    expect(at(real.opened, 1).session.prompts[0]).toContain("Your conversation started fresh");
  });
});
