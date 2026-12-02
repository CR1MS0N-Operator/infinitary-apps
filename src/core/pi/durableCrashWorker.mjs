// Crash-resume worker for the pi-durable prototype
// (`src/core/pi/durablePiSession.crash.integration.test.ts`): a plain-node
// child process that opens the same pi-durable harness shape the adapter
// builds - the adapter's own factory takes a scripted in-process provider
// the worker cannot share - submits one prompt whose tool writes step lines
// slowly, and waits. The test kills it mid-tool with SIGKILL, starts it
// again with mode "resume", and proves the harness's own replay policy:
// a replay-safe tool reruns from its top, a replay-unsafe one answers with
// the typed interrupted error. No network, no secrets: the model is a
// scripted stand-in stream.

import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";
import { createRegistry, defineExtension, defineTool, Harness } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";

const context = BACKGROUND_CONTEXT;
const dir = process.argv[2];
const mode = process.argv[3] ?? "start";
const logFile = join(dir, "worker-log.txt");
const log = (line) => {
  appendFileSync(logFile, `${new Date().toISOString()} pid=${process.pid} ${line}\n`);
};

function makeAssistant(content, stopReason) {
  return {
    role: "assistant",
    content,
    api: "scripted",
    provider: "scripted",
    model: "scripted-1",
    usage: {
      input: 10,
      output: 5,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 15,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason,
    timestamp: Date.now(),
  };
}

function scriptedStream(transcript) {
  const stream = createAssistantMessageEventStream();
  const messages = transcript.messages;
  const hasToolResult = messages.some((m) => m.role === "toolResult");
  let message;
  if (!hasToolResult) {
    message = makeAssistant(
      [{ type: "toolCall", id: "call-1", name: "record_steps", arguments: { steps: 4 } }],
      "toolUse",
    );
  } else {
    const result = messages.findLast((m) => m.role === "toolResult");
    const text = (result?.content ?? [])
      .filter((c) => c.type === "text")
      .map((c) => c.text)
      .join(" ");
    message = makeAssistant([{ type: "text", text: `Done. The tool reported: ${text}` }], "stop");
  }
  const start = makeAssistant([], "pending");
  start.timestamp = message.timestamp;
  queueMicrotask(() => {
    stream.push({ type: "start", partial: start });
    const partial = { ...message, content: [] };
    let index = 0;
    for (const piece of message.content) {
      if (piece.type === "toolCall") {
        stream.push({ type: "toolcall_start", contentIndex: index, partial });
        partial.content = [...partial.content, { ...piece, arguments: {} }];
        stream.push({
          type: "toolcall_delta",
          contentIndex: index,
          delta: JSON.stringify(piece.arguments),
          partial,
        });
        stream.push({ type: "toolcall_end", contentIndex: index, toolCall: piece, partial });
      } else {
        stream.push({ type: "text_start", contentIndex: index, partial });
        partial.content = [...partial.content, { type: "text", text: "" }];
        stream.push({ type: "text_delta", contentIndex: index, delta: piece.text, partial });
        stream.push({ type: "text_end", contentIndex: index, content: piece.text, partial });
      }
      index += 1;
    }
    stream.push({
      type: "done",
      reason: message.stopReason === "toolUse" ? "toolUse" : "stop",
      message,
    });
    stream.end();
  });
  return stream;
}

function scriptedProvider() {
  return {
    id: "scripted",
    name: "Scripted stand-in (no network)",
    auth: {
      apiKey: {
        name: "Scripted",
        resolve: async () => ({ auth: {}, source: "scripted" }),
      },
    },
    getModels() {
      return [
        {
          id: "scripted-1",
          name: "Scripted model 1",
          api: "scripted",
          provider: "scripted",
          baseUrl: "none://scripted",
          input: ["text"],
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          reasoning: false,
          contextWindow: 128000,
          maxTokens: 4096,
        },
      ];
    },
    stream(_model, transcript) {
      return scriptedStream(transcript);
    },
    streamSimple(_model, transcript) {
      return scriptedStream(transcript);
    },
  };
}

// The per-tool replay decision under test, passed in by the case.
const recordSteps = defineTool({
  name: "record_steps",
  description: "Write numbered step lines to a file, pausing between them",
  replay: process.env.WORKER_REPLAY ?? "safe",
  parameters: {
    type: "object",
    properties: { steps: { type: "number" } },
    required: ["steps"],
  },
  execute: async (args) => {
    const file = join(dir, "tool-steps.txt");
    appendFileSync(file, `begin pid=${process.pid} steps=${args.steps}\n`);
    for (let i = 1; i <= args.steps; i++) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      appendFileSync(file, `step ${i} pid=${process.pid}\n`);
    }
    return { output: [{ type: "text", text: `recorded ${args.steps} steps` }] };
  },
});

const models = createModels();
models.setProvider(scriptedProvider());
const registry = createRegistry();
registry.install(defineExtension({ name: "infinitary", tools: [recordSteps] }));

const harness = await Harness.open(
  await openNodeSqliteStorage(join(dir, "session.sqlite")),
  {
    models,
    registry,
    onReport: (report) => log(`REPORT ${report.kind}`),
  },
  context,
);
const root = await harness.root(context, {
  agent: { model: { provider: "scripted", modelId: "scripted-1" } },
});
writeFileSync(join(dir, `pid-${mode}.txt`), String(process.pid));

async function dumpTranscript() {
  const entries = [];
  const view = await root.context(context);
  for (const entry of view.entries) {
    const model = entry.model?.[0];
    let detail = "";
    if (model?.role === "assistant") {
      detail = `${model.content.map((c) => (c.type === "text" ? `text:${c.text.slice(0, 80)}` : `toolCall:${c.name}`)).join(", ")} [${model.stopReason}]`;
    } else if (model?.role === "toolResult") {
      detail =
        model.content
          .filter((c) => c.type === "text")
          .map((c) => c.text)
          .join(" ")
          .slice(0, 120) + (model.isError ? " [ERROR]" : "");
    } else if (model?.role === "user") {
      detail = typeof model.content === "string" ? model.content.slice(0, 80) : "";
    }
    entries.push(`entry ${entry.id} ${entry.kind} ${detail}`);
  }
  writeFileSync(join(dir, `transcript-${mode}.txt`), `${entries.join("\n")}\n`);
}

if (mode === "start") {
  log("submitting input");
  const submission = await root.submit(
    { type: "input", content: "Record four steps, then confirm.", requestId: "crash-input-1" },
    context,
  );
  log(`submission ${submission.id} admitted; waiting to be killed mid-tool`);
  const settled = await submission.wait(context);
  log(`submission settled: ${settled.status}`);
  await dumpTranscript();
  await harness.close(context);
  writeFileSync(join(dir, "finished-start.txt"), settled.status);
} else {
  harness.resume();
  // Exactly-once: re-admitting the same request id finds the original
  // submission instead of writing a second user message.
  const again = await root.submit(
    { type: "input", content: "Record four steps, then confirm.", requestId: "crash-input-1" },
    context,
  );
  log(`resumed; re-admission returned submission ${again.id}`);
  const settled = await again.wait(context);
  log(
    `RESUMED settled: status=${settled.status}${settled.status === "unanswered" ? ` reason=${settled.reason}` : ""}`,
  );
  await dumpTranscript();
  await harness.close(context);
  writeFileSync(
    join(dir, "finished-resume.txt"),
    `${settled.status}${settled.status === "unanswered" ? `:${settled.reason}` : ""} submission=${again.id}`,
  );
}
process.exit(0);
