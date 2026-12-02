import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import type { StubApi } from "../../../tests/helpers/anthropicDialect";
import { durablePiContractWorld } from "../../../tests/helpers/durablePiContractWorld";
import { piContractModels } from "../../../tests/helpers/piContractWorld";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seatSpec } from "../../../tests/helpers/seatSession";
import {
  CONTRACT_TOOL,
  CONTRACT_TOOL_RESULT,
  startContractApi,
} from "../../../tests/helpers/sessionContract";
import type { ModelSession, SessionEvent } from "../session/session";
import { boundTool } from "../session/tools";

/**
 * The pi-durable prototype's own suite: the seam behaviors the adoption
 * decision named, driven against the same local stub API the stock Pi
 * contract harness answers with. Not the shared session contract suite,
 * which the stock backend keeps; each case here is one of the captain's
 * adoption words: submissions for prompts, native steer via whenBusy,
 * SessionEvents from the committed conversation state, and the seam's
 * abort and resume shape.
 */

let api: StubApi;
let session: ModelSession | undefined;

beforeAll(async () => {
  api = await startContractApi();
});

afterAll(async () => {
  await api.close();
});

afterEach(async () => {
  session?.dispose();
  await session?.closed();
  session = undefined;
});

async function world() {
  const modelsPath = piContractModels(api);
  const runtime = await ModelRuntime.create({
    authPath: join(modelsPath, "..", "auth.json"),
    modelsPath,
    allowModelNetwork: false,
  });
  return durablePiContractWorld(api, runtime);
}

function contractTool(run?: () => void | Promise<void>) {
  return boundTool({
    name: CONTRACT_TOOL,
    label: "Look up",
    description: "Look the contract answer up.",
    parameters: Type.Object({}),
    run: async () => {
      await run?.();
      return { text: CONTRACT_TOOL_RESULT };
    },
  });
}

async function until(expectation: () => boolean, ms = 10_000, what?: string): Promise<void> {
  const end = Date.now() + ms;
  while (!expectation()) {
    if (Date.now() > end)
      throw new Error(`Timed out waiting for ${what ?? "the durable session"}.`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

it("a rolling prompt becomes a submission whose answer ends the turn", async () => {
  const fixture = await world();
  fixture.answer({ tool: CONTRACT_TOOL, answer: "left" });
  const events: SessionEvent[] = [];
  session = await fixture.factory.open(
    seatSpec({
      cwd: fixture.homeDir,
      sessionsDir: fixture.paths.firstmateSessionsDir,
      binding: fixture.binding,
      model: fixture.model,
      tools: [contractTool()],
    }),
  );
  collectInto(session, events);
  await session.prompt("Which way?");
  await until(() => events.some((event) => event.type === "turn_closed"));
  const closed = events.findLast((event) => event.type === "turn_closed");
  expect(closed?.type === "turn_closed" ? closed.text : undefined).toBe("left");
  // The tool ran between the model's two answers, once.
  const starts = events.filter((event) => event.type === "tool_start");
  const ends = events.filter((event) => event.type === "tool_end");
  expect(starts).toHaveLength(1);
  expect(starts[0]).toMatchObject({ toolName: CONTRACT_TOOL });
  expect(ends).toHaveLength(1);
  expect(ends[0]).toMatchObject({ isError: false });
  // The question reached the model in the request context.
  await fixture.reached();
  expect(fixture.served().at(-1)?.said).toContain("Which way?");
}, 30_000);

function collectInto(sessionToWatch: ModelSession, events: SessionEvent[]): void {
  sessionToWatch.subscribe((event) => events.push(event));
}

it("a steer joins the running turn at its next round boundary, natively", async () => {
  const fixture = await world();
  fixture.answer("loop");
  let runs = 0;
  const slowTool = boundTool({
    name: CONTRACT_TOOL,
    label: "Look up",
    description: "Look the contract answer up.",
    parameters: Type.Object({}),
    run: async () => {
      runs += 1;
      await new Promise((resolve) => setTimeout(resolve, 300));
      return { text: CONTRACT_TOOL_RESULT };
    },
  });
  session = await fixture.factory.open(
    seatSpec({
      cwd: fixture.homeDir,
      sessionsDir: fixture.paths.firstmateSessionsDir,
      binding: fixture.binding,
      model: fixture.model,
      tools: [slowTool],
    }),
  );
  const events: SessionEvent[] = [];
  collectInto(session, events);
  await session.prompt("Which way?");
  // Wait until the first tool round is running, then steer mid-run.
  await until(() => runs > 0);
  await session.steer("Answer with exactly one of: left, right.");
  // The steer is placed in the running turn: the next model request's
  // context carries it as a user message after the first tool result,
  // never as the start of a new turn.
  await until(() => fixture.served().length >= 2);
  const second = fixture.served()[1];
  expect(second?.said).toContain("Answer with exactly one of: left, right.");
}, 30_000);

it("a prompt re-admitted with the same order does not write twice", async () => {
  const fixture = await world();
  fixture.answer({ text: "right" });
  session = await fixture.factory.open(
    seatSpec({
      cwd: fixture.homeDir,
      sessionsDir: fixture.paths.firstmateSessionsDir,
      binding: fixture.binding,
      model: fixture.model,
      tools: [contractTool()],
    }),
  );
  const events: SessionEvent[] = [];
  collectInto(session, events);
  await session.prompt("Which way?", undefined, "order-1");
  await session.prompt("Which way?", undefined, "order-1");
  await until(() => events.some((event) => event.type === "turn_closed"));
  // One user input reached the model context: the second admission found
  // the first submission.
  const reads = events.filter((event) => event.type === "input_read");
  expect(reads).toHaveLength(1);
}, 30_000);

it("a model failure ends the run with the typed failure the events carry", async () => {
  const fixture = await world();
  fixture.answer({ refuse: 401 });
  session = await fixture.factory.open(
    seatSpec({
      cwd: fixture.homeDir,
      sessionsDir: fixture.paths.firstmateSessionsDir,
      binding: fixture.binding,
      model: fixture.model,
      tools: [contractTool()],
    }),
  );
  const events: SessionEvent[] = [];
  collectInto(session, events);
  await session.prompt("Which way?");
  // pi-durable retries first (its own retry policy owns that), then the
  // run ends without an answer and the failure reaches the owner.
  await until(() => events.some((event) => event.type === "turn_failed"), 20_000);
  const failure = events.find((event) => event.type === "turn_failed");
  expect(failure?.type === "turn_failed" ? failure.error : "").toBeTruthy();
  // Exactly one failure event per failed turn: the committed error entry
  // carries it, so the run failure committed beside it emits no second.
  // The closing event lands in the same projection pass, so once it is
  // seen every failure emission of this commit has arrived.
  await until(() => events.some((event) => event.type === "turn_closed"), 20_000);
  expect(events.filter((event) => event.type === "turn_failed").length).toBe(1);
}, 30_000);

it("the resume token reopens the same conversation", async () => {
  const fixture = await world();
  fixture.answer({ text: "left" });
  session = await fixture.factory.open(
    seatSpec({
      cwd: fixture.homeDir,
      sessionsDir: fixture.paths.firstmateSessionsDir,
      binding: fixture.binding,
      model: fixture.model,
      tools: [contractTool()],
    }),
  );
  const first: SessionEvent[] = [];
  collectInto(session, first);
  await session.prompt("Which way?");
  await until(() => first.some((event) => event.type === "turn_closed"));
  const resume = session.resume();
  expect(resume?.backend).toBe("pi");
  session.dispose();
  await session.closed();
  // Reopen on the same token: the second conversation continues the first,
  // so the next prompt's request still carries the first question.
  fixture.answer({ text: "right" });
  session = await fixture.factory.open(
    seatSpec({
      cwd: fixture.homeDir,
      sessionsDir: fixture.paths.firstmateSessionsDir,
      binding: fixture.binding,
      model: fixture.model,
      tools: [contractTool()],
      ...(resume ? { resume } : {}),
    }),
  );
  const second: SessionEvent[] = [];
  collectInto(session, second);
  await session.prompt("Again?");
  await until(() => second.some((event) => event.type === "turn_closed"));
  const requests = fixture.served();
  expect(requests.at(-1)?.said).toContain("Which way?");
}, 40_000);

it("instructions served mid-turn wait for the idle boundary, then reach the next turn", async () => {
  const fixture = await world();
  fixture.answer({ tool: CONTRACT_TOOL, answer: "left" });
  session = await fixture.factory.open(
    seatSpec({
      cwd: fixture.homeDir,
      sessionsDir: fixture.paths.firstmateSessionsDir,
      binding: fixture.binding,
      model: fixture.model,
      tools: [contractTool()],
    }),
  );
  const events: SessionEvent[] = [];
  collectInto(session, events);
  await session.prompt("Which way?");
  // The first round is underway when the new instructions arrive: the seam
  // serves them at the next idle boundary, never mid-turn.
  await until(() => fixture.served().length >= 1);
  session.serveInstructions({ text: "Serve the contract exactly.", sha: "sha-of-it" });
  await until(() => events.some((event) => event.type === "turn_closed"), 20_000);
  expect(JSON.stringify(fixture.served())).not.toContain("Serve the contract exactly.");
  // The run over, the instructions are in place: the next prompt's request carries them.
  await session.prompt("Once more?");
  await until(() => fixture.served().length >= 3, 20_000);
  expect(JSON.stringify(fixture.served().at(-1))).toContain("Serve the contract exactly.");
}, 30_000);

it("an out-of-allowance refusal carries its typed cut-off, as the stock backend classifies it", async () => {
  // xAI's 402 is the typed fact the allowance is spent; the runtime here is
  // the same stub API registered under the xai provider name so the
  // classification path the stock backend shares sees its own input.
  const store = join(scratchDir("infinitary-durable-xai-store-"), "store");
  mkdirSync(store, { recursive: true, mode: 0o700 });
  const modelsPath = join(store, "models.json");
  writeFileSync(
    modelsPath,
    JSON.stringify({
      providers: {
        xai: {
          name: "Contract stub as xAI",
          baseUrl: api.url,
          api: "anthropic-messages",
          apiKey: "stub-key",
          models: [{ id: "stub-1", name: "Stub", input: ["text"], maxTokens: 32_000 }],
        },
      },
    }),
  );
  const runtime = await ModelRuntime.create({
    authPath: join(modelsPath, "..", "auth.json"),
    modelsPath,
    allowModelNetwork: false,
  });
  const fixture = await durablePiContractWorld(api, runtime);
  fixture.answer({ refuse: 402 });
  session = await fixture.factory.open(
    seatSpec({
      cwd: fixture.homeDir,
      sessionsDir: fixture.paths.firstmateSessionsDir,
      binding: fixture.binding,
      model: { provider: "xai", id: "stub-1" },
      tools: [contractTool()],
    }),
  );
  const events: SessionEvent[] = [];
  collectInto(session, events);
  await session.prompt("Which way?");
  await until(() => events.some((event) => event.type === "turn_failed"), 20_000);
  const failure = events.find((event) => event.type === "turn_failed");
  expect(failure?.type === "turn_failed" ? failure.cutOff?.class : undefined).toBe("no_headroom");
}, 30_000);

it("an abort mid-run ends the turn with the failure the owner names", async () => {
  const fixture = await world();
  fixture.answer("hang");
  session = await fixture.factory.open(
    seatSpec({
      cwd: fixture.homeDir,
      sessionsDir: fixture.paths.firstmateSessionsDir,
      binding: fixture.binding,
      model: fixture.model,
      tools: [contractTool()],
    }),
  );
  const events: SessionEvent[] = [];
  collectInto(session, events);
  await session.prompt("Which way?");
  await until(() => fixture.served().length >= 1, 20_000);
  await session.abort("The owner stopped this turn.");
  await until(() => events.some((event) => event.type === "turn_failed"), 20_000);
  const failure = events.find((event) => event.type === "turn_failed");
  expect(failure?.type === "turn_failed" ? failure.error : "").toContain(
    "The owner stopped this turn.",
  );
}, 30_000);

it("an abort hands back the steer no turn took, read from the session record", async () => {
  const fixture = await world();
  fixture.answer("hang");
  session = await fixture.factory.open(
    seatSpec({
      cwd: fixture.homeDir,
      sessionsDir: fixture.paths.firstmateSessionsDir,
      binding: fixture.binding,
      model: fixture.model,
      tools: [contractTool()],
    }),
  );
  const events: SessionEvent[] = [];
  collectInto(session, events);
  await session.prompt("Which way?");
  await until(() => fixture.served().length >= 1, 20_000);
  // The steer is admitted durably while the turn runs, so it sits in the
  // conversation's inbox record unanswered.
  await session.steer("Answer with exactly one of: left, right.");
  await session.abort();
  await until(() => events.some((event) => event.type === "turn_failed"), 20_000);
  expect(session.takeUndeliveredSteers()).toContain("Answer with exactly one of: left, right.");
}, 30_000);

it("the model-turn cap is pi-durable's own engine, ending a looping run with turn_failed", async () => {
  const fixture = await world();
  fixture.answer("loop");
  const turnCapped = seatSpec({
    cwd: fixture.homeDir,
    sessionsDir: fixture.paths.firstmateSessionsDir,
    binding: fixture.binding,
    model: fixture.model,
    tools: [contractTool()],
  });
  if (turnCapped.bounds?.request) turnCapped.bounds.request.maxModelTurns = 2;
  session = await fixture.factory.open(turnCapped);
  const events: SessionEvent[] = [];
  collectInto(session, events);
  await session.prompt("Which way?");
  // The tool loop never ends on its own; the harness's own turn cap ends it.
  await until(() => events.some((event) => event.type === "turn_failed"), 30_000);
  const failure = events.find((event) => event.type === "turn_failed");
  expect(failure?.type === "turn_failed" ? failure.error : "").toContain("turn_limit");
}, 45_000);

it("a transient error the harness retries never projects as a failure", async () => {
  // The first request is refused once with a retryable overload, the retry
  // answers: the turn succeeds, and no turn_failed or premature turn_closed
  // ever fires for the retried attempt - the stock backend's usage-only
  // shape for attempts the turn retries.
  const fixture = await world();
  fixture.answer({ overloadOnce: "left" });
  session = await fixture.factory.open(
    seatSpec({
      cwd: fixture.homeDir,
      sessionsDir: fixture.paths.firstmateSessionsDir,
      binding: fixture.binding,
      model: fixture.model,
      tools: [contractTool()],
    }),
  );
  const events: SessionEvent[] = [];
  collectInto(session, events);
  await session.prompt("Which way?");
  await until(() => events.some((event) => event.type === "turn_closed"), 30_000);
  expect(events.filter((event) => event.type === "turn_failed")).toHaveLength(0);
  expect(events.filter((event) => event.type === "turn_closed")).toHaveLength(1);
}, 45_000);

it("an owner-worded abort wins over a retried attempt's transient error", async () => {
  // The first attempt is refused with a retryable overload, the retry hangs
  // and the owner stops the turn: the failure carries the owner's words, not
  // the transient error's, and no cut-off classification rides along - the
  // seam's order the adapter's own comment names.
  const fixture = await world();
  fixture.answer("overloadThenHang");
  session = await fixture.factory.open(
    seatSpec({
      cwd: fixture.homeDir,
      sessionsDir: fixture.paths.firstmateSessionsDir,
      binding: fixture.binding,
      model: fixture.model,
      tools: [contractTool()],
    }),
  );
  const events: SessionEvent[] = [];
  collectInto(session, events);
  await session.prompt("Which way?");
  await until(() => fixture.served().length >= 2, 20_000);
  await session.abort("The owner stopped this turn.");
  await until(() => events.some((event) => event.type === "turn_failed"), 20_000);
  const failures = events.filter((event) => event.type === "turn_failed");
  expect(failures).toHaveLength(1);
  const failure = failures[0];
  expect(failure?.type === "turn_failed" ? failure.error : "").toContain(
    "The owner stopped this turn.",
  );
  expect(failure?.type === "turn_failed" ? failure.error : "").not.toContain("overloaded");
}, 30_000);

it("a compaction the harness runs projects as the seam's compacted events", async () => {
  // The harness's own compaction engine does the work; the adapter's part
  // is the projection: a committed pi.compaction entry is context_compacted
  // with its pseudo-tool span, and nothing in the adapter decides it. The
  // threshold path needs the provider's own usage accounting, which the
  // scripted stand-in cannot supply, so the drive is the harness's manual
  // compaction - the same engine, the same committed entries.
  const fixture = await world();
  fixture.answer({ tool: CONTRACT_TOOL, answer: "left" });
  session = await fixture.factory.open(
    seatSpec({
      cwd: fixture.homeDir,
      sessionsDir: fixture.paths.firstmateSessionsDir,
      binding: fixture.binding,
      model: fixture.model,
      tools: [contractTool()],
    }),
  );
  const events: SessionEvent[] = [];
  collectInto(session, events);
  await session.prompt("Which way?");
  await until(() => events.some((event) => event.type === "turn_closed"), 30_000);
  // The BoundsWatcher's inner session is the durable one; its conversation
  // is the harness's own handle, white-box for this one drive.
  const wrapped = session as unknown as {
    inner?: { conversation?: { compact(i: string | undefined, c: unknown): Promise<unknown> } };
  };
  const conversation = wrapped.inner?.conversation;
  if (!conversation) throw new Error("The durable session's conversation handle is unreachable.");
  await conversation.compact(undefined, BACKGROUND_CONTEXT);
  await until(
    () =>
      events.some(
        (event) =>
          event.type === "context_compacted" ||
          (event.type === "tool_start" && event.toolName === "compaction"),
      ),
    30_000,
    "the harness's compaction",
  );
  expect(
    events.some(
      (event) =>
        event.type === "context_compacted" ||
        (event.type === "tool_start" && event.toolName === "compaction"),
    ),
  ).toBe(true);
}, 45_000);
