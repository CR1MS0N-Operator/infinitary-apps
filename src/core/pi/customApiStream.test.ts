import type { AssistantMessage, Model } from "@earendil-works/pi-ai";
import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript";
import { describe, expect, it } from "vitest";
import { crewProblem, isProviderRefusal } from "../../shared/plainProblem";
import { CustomApiError } from "./customApiPolicy";
import { customApiStream } from "./customApiStream";
import { fmEventsFromPiEvent } from "./piEvents";

/**
 * Outside issue #1393: a custom connection's server refused every turn with
 * a 400, and the task read "The server could not complete the request." on
 * each try, so the crew never counted it as a refusal and retried the same
 * history every fifteen minutes with no end (docs/inbox.md, "Stuck at its
 * provider").
 */

const model = {
  id: "claude-opus-5-5",
  api: "anthropic-messages",
  provider: "firstmate-custom-synthetic",
  maxTokens: 16_000,
} as Model<"anthropic-messages">;

// The reason a binding gateway gave, which the transport keeps on the error.
const REASON =
  "messages.1.content.0: Invalid `signature` in `thinking` block. The block is bound to a different conversation.";

async function failedTurn(error: CustomApiError): Promise<AssistantMessage | undefined> {
  const stream = customApiStream(async () => {
    throw error;
  })(model, normalizeContext({ messages: [] }), {});
  for await (const event of stream) if (event.type === "error") return event.error;
  return undefined;
}

async function failedTurnWords(error: CustomApiError): Promise<string | undefined> {
  return (await failedTurn(error))?.errorMessage;
}

/** The `turn_failed` event the crew reads when Pi ends the turn on that message. */
async function turnFailed(error: CustomApiError) {
  const message = await failedTurn(error);
  return fmEventsFromPiEvent({ type: "turn_end", message }, "task-1", model.provider).find(
    (event) => event.type === "turn_failed",
  );
}

describe("the words a custom connection's failed turn records", () => {
  it("names a refused request's 4xx, so the crew counts it as a refusal, and leaves its reason out", async () => {
    const words = await failedTurnWords(
      new CustomApiError("server", 400, undefined, undefined, REASON),
    );
    expect(words).toBe("The server refused the request (400).");
    expect(isProviderRefusal(words)).toBe(true);
    expect(crewProblem(words)).toBe("the provider refused the crewmate's request");
  });

  it("carries a refused request's reason to the crew beside its words, never in them", async () => {
    expect(
      await turnFailed(new CustomApiError("server", 400, undefined, undefined, REASON)),
    ).toEqual({
      type: "turn_failed",
      taskId: "task-1",
      error: "The server refused the request (400).",
      serverReason: REASON,
    });
  });

  it("carries no reason for a failure the server gave none for", async () => {
    expect(await turnFailed(new CustomApiError("server", 503))).toEqual({
      type: "turn_failed",
      taskId: "task-1",
      error: "The server could not complete the request.",
    });
  });

  it("keeps a server failure, which waiting can pass, out of the refusals", async () => {
    const words = await failedTurnWords(new CustomApiError("server", 503));
    expect(words).toBe("The server could not complete the request.");
    expect(isProviderRefusal(words)).toBe(false);
  });

  it("carries a 429's Retry-After and status beside its words for the shared breaker", async () => {
    // Intent: upstream issue #3699, a custom provider's 429 wait reaches the breaker typed.
    expect(
      await turnFailed(
        new CustomApiError("rate-limit", 429, undefined, undefined, undefined, 120_000),
      ),
    ).toEqual({
      type: "turn_failed",
      taskId: "task-1",
      error: "The server is limiting requests. Try again later.",
      retryAfterMs: 120_000,
      status: 429,
    });
  });

  it("carries a 410's status beside its words so a retired model is quarantined", async () => {
    // Intent: upstream issue #3699, a custom provider's 410 retires the model typed.
    expect(await turnFailed(new CustomApiError("server", 410))).toEqual({
      type: "turn_failed",
      taskId: "task-1",
      error: "The server refused the request (410).",
      status: 410,
    });
  });

  it("hands the connection owner the failed turn's model and error", async () => {
    // Intent: upstream issue #3699, a custom 429 records its hold against the model that answered.
    const seen: { category: string; model: string }[] = [];
    const stream = customApiStream(
      async () => {
        throw new CustomApiError("rate-limit", 429, undefined, undefined, undefined, 5_000);
      },
      (error, modelId) => seen.push({ category: error.category, model: modelId }),
    );
    for await (const _event of stream(model, normalizeContext({ messages: [] }), {})) {
      // Drain the stream to let the failed turn report itself.
    }
    expect(seen).toEqual([{ category: "rate-limit", model: model.id }]);
  });
});
