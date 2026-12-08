import { describe, expect, it } from "vitest";
import {
  emptyTurnBill,
  noteTurnBillTurn,
  TurnBill,
  turnBillLine,
  turnBillSampleOf,
} from "./turnBill";

/**
 * The live turn bill a crewmate reads on new dynamic messages: the ask is
 * INA2-59's adopted step - a ~20-token footer with turn, context, cache and
 * cost on dynamic tool/steer messages only, without breaking prompt-cache
 * prefixes and with no counters on the captain's own window.
 */

/** The last text part of an annotated message, as a test reads it. */
function lastText(message: unknown): string {
  const parts = (message as { content?: { type?: string; text?: string }[] }).content ?? [];
  const texts = parts.filter((part) => part.type === "text");
  const last = texts[texts.length - 1];
  if (!last || last.text === undefined) throw new Error("the message carries no text");
  return last.text;
}

function turnMessage(usage: {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite?: number;
  costTotal?: number;
  durationMs?: number;
  stopReason?: string;
}) {
  return {
    role: "assistant",
    content: [],
    stopReason: usage.stopReason ?? "stop",
    usage: {
      input: usage.input,
      output: usage.output,
      cacheRead: usage.cacheRead,
      cacheWrite: usage.cacheWrite ?? 0,
      totalTokens: usage.input + usage.output,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: usage.costTotal ?? 0 },
    },
    ...(usage.durationMs !== undefined ? { durationMs: usage.durationMs } : {}),
    timestamp: Date.now(),
  };
}

function userMessage(text: string) {
  return { role: "user", content: [{ type: "text", text }], timestamp: Date.now() };
}

function toolResult(text: string) {
  return {
    role: "toolResult",
    toolCallId: "call-1",
    toolName: "bash",
    content: [{ type: "text", text }],
    timestamp: Date.now(),
  };
}

describe("turnBillSampleOf", () => {
  it("reads a completed turn's counts, cost and duration", () => {
    const sample = turnBillSampleOf(
      turnMessage({
        input: 40_000,
        output: 800,
        cacheRead: 34_000,
        costTotal: 0.12,
        durationMs: 9000,
      }),
    );
    expect(sample).toEqual({
      inputTokens: 40_000,
      outputTokens: 800,
      cacheReadTokens: 34_000,
      cacheWriteTokens: 0,
      cost: 0.12,
      durationMs: 9000,
    });
  });

  it("ignores failed and cut turns, whose partial counts misstate cache and cost", () => {
    expect(
      turnBillSampleOf(
        turnMessage({ input: 40_000, output: 0, cacheRead: 0, stopReason: "error" }),
      ),
    ).toBeUndefined();
    expect(
      turnBillSampleOf(
        turnMessage({ input: 40_000, output: 0, cacheRead: 0, stopReason: "aborted" }),
      ),
    ).toBeUndefined();
  });

  it("reads no sample from a message without usage", () => {
    expect(turnBillSampleOf({ role: "assistant", content: [] })).toBeUndefined();
    expect(turnBillSampleOf(undefined)).toBeUndefined();
    expect(turnBillSampleOf(null)).toBeUndefined();
  });
});

describe("turnBillLine", () => {
  it("reads only the turn number before the first turn answered", () => {
    expect(turnBillLine(emptyTurnBill())).toBe("[turn 0]");
  });

  it("carries turn, context, cache share, cumulative cost and duration in one line", () => {
    const state = emptyTurnBill();
    noteTurnBillTurn(state, {
      inputTokens: 7_200,
      outputTokens: 300,
      cacheReadTokens: 6_200,
      cacheWriteTokens: 0,
      cost: 0.031,
      durationMs: 9_000,
    });
    noteTurnBillTurn(state, {
      inputTokens: 5_400,
      outputTokens: 900,
      cacheReadTokens: 35_800,
      cacheWriteTokens: 0,
      cost: 0.2,
      durationMs: 65_000,
    });
    const line = turnBillLine(state);
    expect(line).toBe("[turn 2 · ctx 41.2k · cache 87% · cost $0.231 · last 1m5s]");
  });

  it("counts cache writes in the prompt size, as Pi's own accounting does", () => {
    // A cold cache after compaction is all write and no read: leaving
    // writes out would report a prompt far below its real size.
    const state = emptyTurnBill();
    noteTurnBillTurn(state, {
      inputTokens: 2_000,
      outputTokens: 100,
      cacheReadTokens: 1_000,
      cacheWriteTokens: 5_000,
      cost: 0.01,
      durationMs: 2_000,
    });
    expect(turnBillLine(state)).toContain("ctx 8k");
    expect(turnBillLine(state)).toContain("cache 13%");
  });

  it("leaves the cache share out when the prompt was empty", () => {
    const state = emptyTurnBill();
    noteTurnBillTurn(state, {
      inputTokens: 0,
      outputTokens: 10,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      cost: 0,
      durationMs: 500,
    });
    expect(turnBillLine(state)).toBe("[turn 1 · ctx 0 · cost $0 · last 1s]");
  });

  it("rounds sub-millisecond costs down to a floor marker instead of zero", () => {
    const state = emptyTurnBill();
    noteTurnBillTurn(state, {
      inputTokens: 100,
      outputTokens: 10,
      cacheReadTokens: 50,
      cacheWriteTokens: 0,
      cost: 0.0004,
      durationMs: 100,
    });
    expect(turnBillLine(state)).toContain("cost <$0.001");
  });
});

describe("TurnBill.annotate", () => {
  it("appends the bill to a new user message once, on its last text part", () => {
    const bill = new TurnBill();
    bill.noteTurnEnd(
      turnMessage({ input: 10_000, output: 100, cacheRead: 9_000, costTotal: 0.01 }),
    );
    const steer = userMessage("Keep going.");
    const annotated = bill.annotate([steer])[0];
    expect(lastText(annotated)).toMatch(/^Keep going\.\n\[turn 1 /);
    // The transcript's own object is never mutated.
    expect((steer.content[0] as { text: string }).text).toBe("Keep going.");
  });

  it("leaves input that enters before the first turn bare, forever", () => {
    // The bill carries measurements, which do not exist before a turn
    // completes: the opening brief never wears a contentless counter,
    // even after turns answered.
    const bill = new TurnBill();
    const steer = userMessage("The opening brief.");
    expect(bill.annotate([steer])[0]).toBe(steer);
    bill.noteTurnEnd(
      turnMessage({ input: 10_000, output: 100, cacheRead: 9_000, costTotal: 0.01 }),
    );
    expect(bill.annotate([steer])[0]).toBe(steer);
  });

  it("appends the bill to a new tool result", () => {
    const bill = new TurnBill();
    bill.noteTurnEnd(
      turnMessage({
        input: 4_000,
        output: 500,
        cacheRead: 36_000,
        costTotal: 0.05,
        durationMs: 4000,
      }),
    );
    const result = toolResult("exit 0\n");
    const annotated = bill.annotate([result])[0];
    expect(lastText(annotated)).toBe(
      "exit 0\n\n[turn 1 · ctx 40k · cache 90% · cost $0.050 · last 4s]",
    );
  });

  it("never re-annotates a message it already placed, so the cache prefix survives", () => {
    const bill = new TurnBill();
    bill.noteTurnEnd(
      turnMessage({ input: 10_000, output: 100, cacheRead: 9_000, costTotal: 0.01 }),
    );
    const steer = userMessage("Keep going.");
    const first = bill.annotate([steer])[0];
    expect(lastText(first)).toContain("[turn 1");
    expect(first).not.toBe(steer);
    bill.noteTurnEnd(
      turnMessage({ input: 20_000, output: 100, cacheRead: 18_000, costTotal: 0.02 }),
    );
    // Later turns answered, but the already-sent message keeps the exact
    // bytes frozen at the bill that stood when it entered the conversation,
    // rebuilt or not (Pi rebuilds transcript objects between requests).
    const second = bill.annotate([steer])[0];
    expect(lastText(second)).toBe(lastText(first));
    expect(lastText(second)).not.toContain("[turn 2");
    // A rebuilt transcript object with identical content freezes the same way.
    const rebuilt = userMessage("Keep going.");
    const third = bill.annotate([rebuilt])[0];
    expect(lastText(third)).toBe(lastText(first));
  });

  it("leaves assistant and system messages untouched even when new", () => {
    const bill = new TurnBill();
    const assistant = turnMessage({ input: 100, output: 10, cacheRead: 0 });
    const system = { role: "system", content: [{ type: "text", text: "prompt" }] };
    const annotated = bill.annotate([assistant, system]);
    expect(annotated[0]).toBe(assistant);
    expect(annotated[1]).toBe(system);
  });

  it("leaves a message without text content untouched", () => {
    const bill = new TurnBill();
    const imageOnly = {
      role: "user",
      content: [{ type: "image", data: "aGFzaA==", mimeType: "image/png" }],
    };
    expect(bill.annotate([imageOnly])[0]).toBe(imageOnly);
  });

  it("seeds a restored transcript as already placed", () => {
    const bill = new TurnBill();
    const old = userMessage("The task's original brief.");
    bill.seed([old]);
    bill.noteTurnEnd(turnMessage({ input: 100, output: 10, cacheRead: 0, costTotal: 0.01 }));
    expect(bill.annotate([old])[0]).toBe(old);
  });

  it("counts on from a resumed transcript's turns and cost", () => {
    const bill = new TurnBill();
    bill.seed([
      userMessage("The brief."),
      turnMessage({ input: 2_000, output: 100, cacheRead: 1_000, costTotal: 0.9 }),
      toolResult("done"),
      turnMessage({ input: 3_000, output: 50, cacheRead: 2_500, costTotal: 0.1 }),
    ]);
    // The conversation already took two turns and a dollar before the resume:
    // the footer reads as the conversation's bill, not this segment's.
    const next = bill.annotate([toolResult("after resume")])[0];
    expect(lastText(next)).toContain("turn 2");
    expect(lastText(next)).toContain("ctx 5.5k");
    expect(lastText(next)).toContain("cost $1.00");
  });

  it("marks a plain dynamic message seen once, so later passes never add the bill", () => {
    const bill = new TurnBill();
    const steer = userMessage("Keep going.");
    // First pass: annotated. A turn answers. The same raw object must
    // never grow a second footer, whatever the bill now reads.
    bill.annotate([steer]);
    bill.noteTurnEnd(turnMessage({ input: 10_000, output: 100, cacheRead: 0, costTotal: 0.01 }));
    const again = bill.annotate([steer])[0];
    // Steer entered at turn 0, so it passes bare; a footer never lands on
    // input the model already read without one.
    expect(again).toBe(steer);
    expect((steer.content[0] as { text: string }).text).toBe("Keep going.");
  });

  it("annotates two consecutive requests with a byte-stable shared prefix", () => {
    const bill = new TurnBill();
    const history = userMessage("The brief.");
    bill.seed([history]);
    const steer = userMessage("A steer.");
    // Request one: the history and the new steer.
    const requestOne = bill.annotate([history, steer]);
    bill.noteTurnEnd(
      turnMessage({ input: 20_000, output: 200, cacheRead: 18_000, costTotal: 0.02 }),
    );
    const result = toolResult("done");
    // Request two: the raw transcript objects again (as Pi rebuilds them),
    // plus the new tool result.
    const requestTwo = bill.annotate([userMessage("The brief."), userMessage("A steer."), result]);
    // The shared leading messages serialize identically in their content;
    // only the new tool result carries the refreshed bill. (Timestamps live
    // on transcript objects, never on the wire, so content is what a cache
    // compares.)
    const contentOf = (message: unknown) =>
      JSON.stringify((message as { content?: unknown }).content);
    expect(contentOf(requestTwo[0])).toBe(contentOf(requestOne[0]));
    expect(contentOf(requestTwo[1])).toBe(contentOf(requestOne[1]));
    const annotatedResult = requestTwo[2];
    expect(lastText(annotatedResult)).toContain("cost $0.020");
  });
});
