import { describe, expect, it } from "vitest";
import {
  cacheIsCold,
  PRUNE_COOLDOWN_REQUESTS,
  PRUNE_ENTRY,
  PRUNE_KEPT_RESULTS,
  PRUNE_MIN_CHARS,
  PRUNE_STUB_CHARS,
  prunedResultText,
  ToolOutputPruning,
} from "./toolOutputPruning";

type Message = {
  role: string;
  toolName?: string;
  toolCallId?: string;
  content?: unknown;
  isError?: boolean;
  timestamp: number;
};

const big = (chars: number) => "x".repeat(chars);

/**
 * A conversation of turns, each a question, its tool call and the result:
 * `old` for every turn before the newest `recent`, and `recent` after.
 */
function conversation(
  turns: number,
  options: { old: number; recent: number; toolName?: string; keep?: number },
): Message[] {
  const keep = options.keep ?? 6;
  const messages: Message[] = [];
  for (let turn = 0; turn < turns; turn++) {
    const toolName = options.toolName ?? "bash";
    const chars = turn < turns - keep ? options.old : options.recent;
    messages.push({ role: "user", content: [{ type: "text", text: `q${turn}` }], timestamp: turn });
    messages.push({
      role: "assistant",
      content: [{ type: "toolCall", id: `call-${turn}`, name: toolName, arguments: {} }],
      timestamp: turn,
    });
    messages.push({
      role: "toolResult",
      toolCallId: `call-${turn}`,
      toolName,
      content: [{ type: "text", text: big(chars) }],
      isError: false,
      timestamp: turn,
    });
  }
  return messages;
}

const results = (messages: readonly Message[]) =>
  messages.filter((message) => message.role === "toolResult");
const pruned = (messages: readonly Message[]) =>
  results(messages).filter((message) => JSON.stringify(message.content).includes("Pruned to save"));

const input = { promptTokens: 200_000, cacheCold: false };

describe("pruning old bulky tool results in the request", () => {
  it("prunes oldest first down to 40% of the original tool bytes", () => {
    // Six huge old results and six small recent ones: 600,600 bytes to send, a budget of 240,240.
    const messages = conversation(12, { old: 100_000, recent: 100 });
    const { messages: sent, outcome } = new ToolOutputPruning().prune(messages, input);
    const kept = results(sent);
    const retained = kept.reduce(
      (total, message) => total + String((message.content as { text: string }[])[0]?.text).length,
      0,
    );
    expect(retained).toBeLessThanOrEqual(240_240);
    // Oldest first: the newest old result is untouched while the budget holds.
    expect(pruned(sent).map((message) => message.toolCallId)).toEqual([
      "call-0",
      "call-1",
      "call-2",
      "call-3",
    ]);
    expect(outcome?.ids).toEqual(["call-0", "call-1", "call-2", "call-3"]);
    expect(outcome?.chars).toBeGreaterThan(0);
    expect(outcome?.reason).toBe("it freed 50% of the prompt");
  });

  it("keeps the newest results whole", () => {
    const messages = conversation(12, { old: 100_000, recent: 100 });
    const sent = new ToolOutputPruning().prune(messages, input).messages;
    for (const message of results(sent).slice(-PRUNE_KEPT_RESULTS)) {
      expect(String((message.content as { text: string }[])[0]?.text)).toBe(big(100));
    }
  });

  it("stubs a result short, keeping its call id and tool name", () => {
    const sent = new ToolOutputPruning().prune(
      conversation(12, { old: 100_000, recent: 100 }),
      input,
    ).messages;
    const first = results(sent)[0] as Message;
    const text = (first.content as { text: string }[])[0]?.text ?? "";
    expect(text.length).toBeLessThanOrEqual(PRUNE_STUB_CHARS);
    expect(text).toContain("bash");
    expect(first.toolCallId).toBe("call-0");
    expect(first.toolName).toBe("bash");
  });

  it("keeps what the newest user turns hold, and exempt tools, errors and running calls", () => {
    const messages = conversation(12, { old: 100_000, recent: 100 });
    // A big result inside the newest turns, an app-state read, a failed one and a running one.
    messages.splice(1, 0, { role: "user", content: [], timestamp: 99 });
    const sent = new ToolOutputPruning().prune(messages, {
      ...input,
      running: new Set(["call-1"]),
    }).messages;
    expect(pruned(sent).map((message) => message.toolCallId)).not.toContain("call-1");
    for (const tool of ["tasks", "knowledge", "emit_card", "forge_status", "ask_secret"]) {
      const appState = conversation(12, { old: 100_000, recent: 100, toolName: tool });
      expect(pruned(new ToolOutputPruning().prune(appState, input).messages)).toHaveLength(0);
    }
    const failed = conversation(12, { old: 100_000, recent: 100 });
    for (const message of results(failed)) message.isError = true;
    expect(pruned(new ToolOutputPruning().prune(failed, input).messages)).toHaveLength(0);
    const small = conversation(12, { old: PRUNE_MIN_CHARS - 1, recent: 100 });
    expect(pruned(new ToolOutputPruning().prune(small, input).messages)).toHaveLength(0);
  });

  it("does nothing under 60,000 prompt tokens or within the cooldown", () => {
    const messages = conversation(12, { old: 100_000, recent: 100 });
    const smallPrompt = new ToolOutputPruning();
    expect(
      pruned(smallPrompt.prune(messages, { ...input, promptTokens: 59_999 }).messages),
    ).toHaveLength(0);
    const session = new ToolOutputPruning();
    const cold = { ...input, cacheCold: true };
    expect(
      session.prune(conversation(12, { old: 100_000, recent: 100 }), cold).outcome,
    ).toBeDefined();
    for (let request = 1; request < PRUNE_COOLDOWN_REQUESTS; request++) {
      // Each conversation is longer, so it has results the last one did not.
      const grown = conversation(12 + request, { old: 100_000, recent: 100 });
      expect(session.prune(grown, cold).outcome).toBeUndefined();
    }
    expect(
      session.prune(conversation(12 + PRUNE_COOLDOWN_REQUESTS, { old: 100_000, recent: 100 }), cold)
        .outcome,
    ).toBeDefined();
  });

  it("gives up a warm cache only for a fifth of the prompt, always when it is cold", () => {
    // 6 old results of 3,000 chars free ~4,500 tokens of a 200,000-token prompt.
    const messages = conversation(12, { old: 3_000, recent: 100 });
    expect(new ToolOutputPruning().prune(messages, input).outcome).toBeUndefined();
    expect(
      new ToolOutputPruning().prune(messages, { ...input, cacheCold: true }).outcome?.reason,
    ).toBe("the prompt cache was cold");
  });

  it("counts a model switch and a compaction as a cold cache", () => {
    const messages = conversation(12, { old: 3_000, recent: 100 });
    const switched = new ToolOutputPruning();
    switched.modelUsed("openai/gpt-6");
    switched.modelUsed("anthropic/claude-5");
    expect(switched.prune(messages, input).outcome).toBeDefined();
    const compacted = new ToolOutputPruning();
    compacted.modelUsed("openai/gpt-6");
    compacted.compactedNow();
    expect(compacted.prune(messages, input).outcome).toBeDefined();
  });

  it("never restores a pruned result", () => {
    const session = new ToolOutputPruning();
    const messages = conversation(12, { old: 100_000, recent: 100 });
    session.prune(messages, input);
    const later = session.prune(messages, input).messages;
    expect(pruned(later).map((message) => message.toolCallId)).toEqual([
      "call-0",
      "call-1",
      "call-2",
      "call-3",
    ]);
    // The saved messages are untouched, so the stub is the same words every time.
    const [first] = results(later);
    const content = (first?.content ?? []) as { text?: string }[];
    expect(content[0]?.text).toBe(prunedResultText("bash", 100_000));
    expect(session.prunedIds()).toEqual(["call-0", "call-1", "call-2", "call-3"]);
  });

  it("leaves the conversation's own messages as they are", () => {
    const messages = conversation(12, { old: 100_000, recent: 100 });
    const before = JSON.stringify(messages);
    new ToolOutputPruning().prune(messages, input);
    expect(JSON.stringify(messages)).toBe(before);
  });

  it("calls the cache cold only when a pause outlived its lifetime", () => {
    const now = 1_000_000;
    expect(cacheIsCold({ lifetimeMs: "off", lastRequestEndedAt: now - 1, now })).toBe(true);
    expect(cacheIsCold({ lifetimeMs: 300_000, lastRequestEndedAt: now - 300_001, now })).toBe(true);
    expect(cacheIsCold({ lifetimeMs: 300_000, lastRequestEndedAt: now - 300_000, now })).toBe(
      false,
    );
    expect(cacheIsCold({ lifetimeMs: 300_000, lastRequestEndedAt: undefined, now })).toBe(false);
    expect(cacheIsCold({ lifetimeMs: undefined, lastRequestEndedAt: now - 1, now })).toBe(false);
  });

  it("names its entry and its break-even", () => {
    expect(PRUNE_ENTRY).toBe("tool-output-prune");
    const outcome = new ToolOutputPruning().prune(
      conversation(12, { old: 100_000, recent: 100 }),
      input,
    ).outcome;
    expect(outcome?.freedTokens).toBeGreaterThan(0);
    expect(outcome?.breakEven).toBe(Math.ceil(200_000 / (outcome?.freedTokens ?? 1)));
  });
});
