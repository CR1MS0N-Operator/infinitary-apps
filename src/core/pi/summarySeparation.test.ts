/**
 * Summarization separation (SCR-1596): a summary request's failure carries
 * `requestKind: "summary"`, never counts toward the breaker's health or a
 * failure card, gets one retry on an alternate model of the same provider and
 * then ends the conversation for a fresh one.
 */
import {
  type AssistantMessage,
  type AssistantMessageEvent,
  createAssistantMessageEventStream,
} from "@earendil-works/pi-ai";
import { describe, expect, it } from "vitest";
import { failureClassOf, failureRank, isEscalation } from "../orchestrator/failureCardPolicy";
import { endedTurn, type FirstmateTurn } from "../orchestrator/firstmateTurn";
import { fmEventsFromPiEvent } from "./piEvents";
import { guardSummaries, SUMMARY_FAILED_TEXT } from "./summaryLimit";
import type { ModelRuntime } from "./types";

const zero = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const modelOf = (id: string) => ({
  id,
  name: id,
  api: "openai-completions",
  provider: "custom",
  baseUrl: "http://127.0.0.1:9/v1",
  reasoning: false,
  input: ["text"],
  contextWindow: 100_000,
  maxTokens: 2_000,
  cost: { ...zero },
});
const messageOf = (id: string, stopReason: "stop" | "error", errorMessage?: string) =>
  ({
    role: "assistant",
    content: stopReason === "stop" ? [{ type: "text", text: "folded" }] : [],
    api: "openai-completions",
    provider: "custom",
    model: id,
    usage: { ...zero, totalTokens: 0, cost: { ...zero, total: 0 } },
    stopReason,
    ...(errorMessage ? { errorMessage } : {}),
    timestamp: 0,
  }) as AssistantMessage;

function fakeRuntime(handler: (id: string) => "ok" | "fail") {
  const models = new Map([
    ["custom/primary", modelOf("primary")],
    ["custom/alt", modelOf("alt")],
  ]);
  const calls: string[] = [];
  const runtime = {
    getModel: (provider: string, id: string) => models.get(`${provider}/${id}`),
    streamSimple: (model: { id: string }) => {
      calls.push(model.id);
      const stream = createAssistantMessageEventStream();
      queueMicrotask(() => {
        if (handler(model.id) === "ok") {
          stream.push({
            type: "done",
            reason: "stop",
            message: messageOf(model.id, "stop"),
          } as AssistantMessageEvent);
        } else {
          stream.push({
            type: "error",
            reason: "error",
            error: messageOf(model.id, "error", "provider failed the summary"),
          } as AssistantMessageEvent);
        }
        stream.end();
      });
      return stream;
    },
  };
  return { runtime: runtime as unknown as ModelRuntime, calls };
}

describe("summarization separation", () => {
  it("marks a summary failure and keeps it off model health and the failure card", () => {
    // Intent: SCR-1596, a summary failure is not a turn failure: no health strike, no card, no refusal count.
    const events = fmEventsFromPiEvent(
      {
        type: "turn_end",
        message: {
          role: "assistant",
          stopReason: "error",
          errorMessage: "Summarization failed: connection lost",
          diagnostics: [
            { type: "custom_api_wait", details: { retryAfterMs: "45000", status: "429" } },
          ],
        },
      },
      "task-1",
      "custom",
    );
    const failed = events.find((event) => event.type === "turn_failed");
    expect(failed).toMatchObject({
      type: "turn_failed",
      error: "Summarization failed: connection lost",
      requestKind: "summary",
      retryAfterMs: 45_000,
      status: 429,
    });
    // The class is summary (never an escalation), and a plain failure is other.
    expect(failureClassOf("Summarization failed: connection lost")).toBe("summary");
    expect(failureClassOf(SUMMARY_FAILED_TEXT)).toBe("summary");
    expect(failureClassOf("The provider failed the turn.")).toBe("other");
    expect(isEscalation("summary")).toBe(false);
    expect(failureRank("summary")).toBe(1);
    // The turn end carries the summary mark, with no refusal and no card owed.
    const end = endedTurn(
      {
        failed: true,
        contextOverflow: true,
        error: SUMMARY_FAILED_TEXT,
        pausing: false,
        refusal: { words: "refused", inARow: 3, stopsAt: 3, ofConversation: false },
        replyRefused: undefined,
        cutOff: undefined,
        summaryFailure: true,
        retryAfterMs: 45_000,
        status: 429,
      } as unknown as FirstmateTurn,
      false,
      false,
    );
    expect(end.kind).toBe("failed");
    if (end.kind === "failed") {
      expect(end.failure.summaryFailure).toBe(true);
      expect(end.failure.refusal).toBeUndefined();
      expect(end.failure.recoverContext).toBe(true);
      expect(end.failure.retryAfterMs).toBe(45_000);
      expect(end.failure.status).toBe(429);
    }
  });

  it("retries a failed summary once on an alternate model, then opens a fresh conversation", async () => {
    // Intent: SCR-1596, one alternate retry on the same provider/account, then the conversation is context-full.
    const first = fakeRuntime((id) => (id === "alt" ? "ok" : "fail"));
    const guard = guardSummaries(first.runtime, 60_000, (model) =>
      model.id === "primary" ? { provider: "custom", id: "alt" } : undefined,
    );
    const model = first.runtime.getModel("custom", "primary");
    if (!model) throw new Error("missing test model");
    const stream = guard.runtime.streamSimple(model, { messages: [] } as never, {
      cacheRetention: "none",
      maxTokens: 2_000,
    });
    const events: AssistantMessageEvent[] = [];
    for await (const event of stream) events.push(event);
    expect(first.calls).toEqual(["primary", "alt"]);
    expect(events.at(-1)?.type).toBe("done");
    expect(guard.failed?.()).toBe(false);

    // Both the primary and the alternate fail: the summary fails, not the model.
    const second = fakeRuntime(() => "fail");
    const failing = guardSummaries(second.runtime, 60_000, () => ({
      provider: "custom",
      id: "alt",
    }));
    const tried = failing.runtime.streamSimple(model, { messages: [] } as never, {
      cacheRetention: "none",
      maxTokens: 2_000,
    });
    const triedEvents: AssistantMessageEvent[] = [];
    for await (const event of tried) triedEvents.push(event);
    expect(second.calls).toEqual(["primary", "alt"]);
    expect(failing.failed?.()).toBe(true);
    const terminal = triedEvents.at(-1);
    expect(terminal).toMatchObject({
      type: "error",
      error: { stopReason: "error", errorMessage: "provider failed the summary" },
    });
    // The conversation is spent: no further summary reaches the provider.
    const later = failing.runtime.streamSimple(model, { messages: [] } as never, {
      cacheRetention: "none",
      maxTokens: 2_000,
    });
    const laterEvents: AssistantMessageEvent[] = [];
    for await (const event of later) laterEvents.push(event);
    expect(second.calls).toEqual(["primary", "alt"]);
    expect(laterEvents.at(-1)).toMatchObject({
      type: "error",
      error: { errorMessage: SUMMARY_FAILED_TEXT },
    });
    // A normal turn of the spent conversation is refused at once too, so its owner opens a fresh one.
    const normal = failing.runtime.streamSimple(model, { messages: [] } as never, {
      maxTokens: 2_000,
    });
    for await (const _event of normal) {
      // drained
    }
    expect(second.calls).toEqual(["primary", "alt"]);
  });
});
