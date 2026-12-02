import { join } from "node:path";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import type { StubApi } from "../../../tests/helpers/anthropicDialect";
import { durablePiContractWorld } from "../../../tests/helpers/durablePiContractWorld";
import { piContractModels } from "../../../tests/helpers/piContractWorld";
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

async function until(expectation: () => boolean, ms = 10_000): Promise<void> {
  const end = Date.now() + ms;
  while (!expectation()) {
    if (Date.now() > end) throw new Error("Timed out waiting for the durable session.");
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
