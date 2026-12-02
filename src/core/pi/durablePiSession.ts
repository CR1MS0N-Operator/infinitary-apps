import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { Context } from "@earendil-works/chord/context";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { type AssistantMessage, isContextOverflow } from "@earendil-works/pi-ai";
import type {
  Conversation,
  ConversationView,
  EntryRecord,
  LiveState,
  Observer,
  ToolSlot,
} from "@earendil-works/pi-durable";
import {
  AssistantEntry,
  CompactionEntry,
  createRegistry,
  defineExtension,
  defineTool,
  Harness,
  InboxDoc,
} from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { CodingTools } from "@earendil-works/pi-durable/tools";
import { classifyBedrockCode, isOutOfCreditsRefusal } from "@shared/authFailure";
import { isCustomApiProvider } from "@shared/customApi";
import { BEDROCK_PROVIDER_ID } from "@shared/providers";
import type {
  ControlProfile,
  ModelSession,
  SessionEvent,
  SessionFactory,
  SessionImage,
  SessionResume,
  SessionSpec,
} from "../session/session";
import { admits, LOCAL_MACHINE_ID, type SessionBackend } from "../session/session";
import { type BoundTool, toolContent } from "../session/tools";
import { bedrockCode } from "./bedrock";
import { usageFromMessage } from "./piEvents";
import type { PiSessionDeps } from "./session";

/**
 * The pi-durable prototype implementation of the one session contract
 * (`src/core/session/`), adopted as a prototype on the Pi Durable spike's
 * answer card (INF pi-durable adoption): prompts are conversation
 * submissions, steer is pi-durable's native `whenBusy: "steer"`, the events
 * the owner reads are derived from the conversation's committed state as
 * its observer reports it, and a crash mid-tool-call is the harness's own
 * replay policy - never INF-3089's app-side repair, which this backend
 * does not carry.
 *
 * The prototype is a parallel Pi backend beside `session.ts`: the same
 * `pi` backend key, the same control profile (native steer), reached only
 * through `durablePiSessionFactory`, which nothing in the host wires yet
 * (wired in the adoption step after this prototype's review). It serves
 * rolling sessions only; a one-shot and the seat's Pi-specific behaviors
 * (resource loader, contract stamps, custom compaction budgets) stay the
 * stock backend's while the prototype proves its core.
 *
 * Policy ownership, one owner each as the adoption decision named: retries
 * are pi-durable's own `retry` policy fed the spec's count; the model-turn
 * cap is the conversation's native `maxTurns`; compaction is pi-durable's
 * own, configured once from the spec's rule. The host's neutral watcher
 * still holds the watched time bounds on the seam's events, unchanged.
 *
 * Replay decisions are per tool: a read-only shell builtin (`read`) may
 * rerun after a crash; every tool that holds side effects - writes, edits,
 * shell and every bound host tool - is `unsafe`, so a crash answers it
 * with the harness's typed interrupted error, the INF-3089 shape produced
 * by the harness itself.
 */

/** pi-durable's storage file for one rolling session, inside the spec's record dir. */
export const DURABLE_STORAGE_NAME = "session.durable.sqlite";

const context: Context = BACKGROUND_CONTEXT;

type Live = LiveState | undefined;

function liveOf(view: ConversationView): Live {
  return view.docs["pi.live"] as Live;
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function userTextOf(message: unknown): string {
  if (!message || typeof message !== "object") return "";
  const content = (message as { content?: unknown }).content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) =>
      part && typeof part === "object" && (part as { type?: unknown }).type === "text"
        ? String((part as { text?: unknown }).text ?? "")
        : "",
    )
    .join("");
}

function assistantTextOf(message: AssistantMessage): string | undefined {
  const text = message.content
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n")
    .trim();
  return text || undefined;
}

/** A per-tool replay decision: only a tool with no side effect may rerun after a crash. */
function replayOf(name: string): "safe" | "unsafe" {
  return name === "read" ? "safe" : "unsafe";
}

/**
 * pi-durable's stream state of one assistant message, diffed cheaply: the
 * committed throttled partial grows monotonically, so deltas are what is
 * new since the last projection.
 */
class StreamDiff {
  private text = "";
  private thinking = "";
  /** Report the new text and thinking of one committed partial. */
  advance(message: AssistantMessage): { text: string; thinking: string } {
    let text = "";
    let thinking = "";
    for (const part of message.content) {
      if (part.type === "text") {
        if (part.text.startsWith(this.text)) text += part.text.slice(this.text.length);
        this.text = part.text;
      }
      if (part.type === "thinking") {
        if (part.thinking.startsWith(this.thinking))
          thinking += part.thinking.slice(this.thinking.length);
        this.thinking = part.thinking;
      }
    }
    return { text, thinking };
  }
}

/**
 * Derives the seam's events from one conversation's committed state, as its
 * observer reports it: nothing uncommitted is ever an event, and a repeated
 * projection emits nothing twice.
 */
class EventProjector {
  private readonly streams = new Map<string, StreamDiff>();
  private readonly slots = new Map<string, ToolSlot>();
  private compactions: { taskId: number; open: boolean }[] = [];
  /** The newest error assistant entry not yet settled by an answer or the run's end. */
  private pendingError: AssistantMessage | undefined;
  private hadRunFailure = false;
  private streaming = false;
  /** Entries the projection already accounted for, by id. */
  private seenEntries = new Set<number>();

  constructor(
    private readonly owner: string,
    private readonly provider: string | undefined,
    private readonly emit: (event: SessionEvent) => void,
    private readonly failure: () => string | undefined,
  ) {}

  /** Fold one observer revision into events. Returns whether a run is live. */
  advance(view: ConversationView): { busy: boolean; entries: readonly EntryRecord[] } {
    const events: SessionEvent[] = [];
    const live = liveOf(view);
    // New committed entries, in order: user inputs are read into context,
    // assistant answers close their turn, a compaction summary compacts.
    for (const entry of view.entries) {
      if (this.seenEntries.has(entry.id)) continue;
      this.seenEntries.add(entry.id);
      const message = entry.model?.[0];
      if (entry.kind === "pi.user" && message) {
        const text = userTextOf(message);
        if (text) events.push({ type: "input_read", textSha256: sha256(text) });
      }
      if (CompactionEntry.is(entry)) {
        // The compaction's own tool_end arrives with the live projection below.
        events.push({ type: "context_compacted", turn: "unknown" });
      }
      if (AssistantEntry.is(entry) && message && typeof message === "object") {
        const assistant = message as AssistantMessage;
        const usage = usageFromMessage(assistant);
        events.push({ type: "turn_end", taskId: this.owner, ...(usage ? { usage } : {}) });
        // A provider-failed turn is its own event, as the stock backend
        // projects it, with the same typed classification: the cut-off and
        // overflow facts the host's consumers read. pi-durable commits the
        // failed entry and the run failure in one commit, so the run-failure
        // projection below suppresses a failure the entry already carried.
        if (assistant.stopReason === "error") {
          // An error entry is not yet the turn's failure: pi-durable retries
          // a transient one and the turn may still answer, while the watch
          // can deliver revisions coalesced, so no same-revision flag is a
          // reliable witness. The stock backend's shape for a retried
          // attempt is usage alone - the turn_end above - so the failure and
          // the close wait here until the run's own end names the outcome:
          // an answer settles the attempt silently, a run failure emits it.
          this.pendingError = assistant;
        } else {
          // An answer settles every retried attempt before it: nothing to
          // fail, and the turn closes on the answer.
          this.pendingError = undefined;
          events.push({
            type: "turn_closed",
            ...(assistantTextOf(assistant) ? { text: assistantTextOf(assistant) } : {}),
          });
        }
      }
    }
    // Streamed partials of the in-flight generation: the request starts
    // when its first committed partial appears; text and thinking are the
    // diff since the last committed partial.
    const generation = live?.generation;
    if (generation?.message) {
      const message = generation.message as unknown as AssistantMessage;
      const key = String(live?.run?.taskId ?? "run");
      const diff = this.streams.get(key) ?? new StreamDiff();
      this.streams.set(key, diff);
      const delta = diff.advance(message);
      if (!this.streaming) {
        this.streaming = true;
        events.push({ type: "request_started" });
      }
      if (delta.text)
        events.push({ type: "assistant_delta", taskId: this.owner, text: delta.text });
      if (delta.thinking)
        events.push({ type: "thinking_delta", taskId: this.owner, text: delta.thinking });
    }
    // Tool slots of the round: a slot's status change is its start or end.
    const current = new Map<string, ToolSlot>();
    for (const slot of live?.tools ?? []) {
      current.set(slot.callId, slot);
      const before = this.slots.get(slot.callId);
      const nowDone = slot.status === "done";
      const wasDone = before?.status === "done";
      if (!before && slot.status !== "done") {
        events.push({
          type: "tool_start",
          taskId: this.owner,
          callId: slot.callId,
          toolName: slot.name,
        });
      }
      if (!wasDone && nowDone) {
        if (!before) {
          events.push({
            type: "tool_start",
            taskId: this.owner,
            callId: slot.callId,
            toolName: slot.name,
          });
        }
        events.push({
          type: "tool_end",
          taskId: this.owner,
          callId: slot.callId,
          toolName: slot.name,
          isError: Boolean(slot.entry === undefined),
        });
      }
    }
    this.slots.clear();
    for (const [key, slot] of current) this.slots.set(key, slot);
    // Compactions as pseudo-tools, as the stock backend projects them.
    const compactions = live?.compactions ?? [];
    for (const compaction of compactions) {
      if (!this.compactions.some((open) => open.taskId === compaction.taskId && open.open)) {
        events.push({
          type: "tool_start",
          taskId: this.owner,
          callId: `${this.owner}:compaction:${compaction.taskId}`,
          toolName: "compaction",
        });
        this.compactions.push({ taskId: compaction.taskId, open: true });
      }
    }
    for (const open of this.compactions) {
      if (open.open && !compactions.some((live) => live.taskId === open.taskId)) {
        open.open = false;
        const failure = live?.compactionFailure;
        events.push({
          type: "tool_end",
          taskId: this.owner,
          callId: `${this.owner}:compaction:${open.taskId}`,
          toolName: "compaction",
          isError: failure?.taskId === open.taskId,
        });
      }
    }
    // A run that ends without an answer is the cut turn's failure. The
    // owner's own failure words (a bound's cut, or its abort) win when set.
    const failure = live?.runFailure;
    if (failure && !this.hadRunFailure) {
      const failed = this.pendingError;
      this.pendingError = undefined;
      if (failed && failure.reason === "model_error") {
        // The run's final failed attempt: the entry's own error, classified
        // the stock backend's way, is the turn's one failure - and its close,
        // as the stock backend closes a failed turn too. Only a model error
        // takes the entry's words: every other end - an abort's owner words,
        // the turn cap, a fault - owns its own reason, and the unsettled
        // attempt settles silently, as an answer would have settled it.
        const error =
          failed.errorMessage ||
          "The model's answer failed." /* i18n-exempt: model-served text, English by the seam. */;
        events.push({
          type: "turn_failed",
          taskId: this.owner,
          ...(this.provider === BEDROCK_PROVIDER_ID
            ? classifyBedrockCode(bedrockCode(failed))
            : { error }),
          ...(isOutOfCreditsRefusal(this.provider, error)
            ? { cutOff: { class: "no_headroom" as const } }
            : {}),
          ...(isContextOverflow(failed) ? { contextOverflow: true as const } : {}),
        });
        events.push({
          type: "turn_closed",
          ...(assistantTextOf(failed) ? { text: assistantTextOf(failed) } : {}),
        });
      } else {
        const error =
          this.failure() ??
          (failure.detail
            ? `${failure.reason}: ${failure.detail}`
            : failure.reason === "aborted"
              ? "The turn was stopped." /* i18n-exempt: model-served text, English by the seam. */
              : `The turn ended without an answer (${failure.reason}).`);
        events.push({ type: "turn_failed", taskId: this.owner, error });
      }
    }
    this.hadRunFailure = failure !== undefined;
    const busy = live?.run !== undefined;
    if (!busy) {
      this.streaming = false;
      this.streams.clear();
      // An idle run never leaves an unsettled attempt: anything pending was
      // resolved by the answer or the run failure above.
      this.pendingError = undefined;
    }
    for (const event of events) this.emit(event);
    return { busy, entries: view.entries };
  }
}

/**
 * pi-durable serves every message through its harness's retry and restart
 * machinery, so a rolling prompt never rejects for a mid-run failure the
 * way Pi's in-process loop does: the failure is the run's outcome, visible
 * in the events, and the submission settles unanswered.
 */
class DurablePiSession implements ModelSession {
  readonly controlProfile: ControlProfile;
  private disposed = false;
  private failure: string | undefined;
  private busy = false;
  private entries: readonly EntryRecord[] = [];
  private promptSerial = 0;
  /** Unique per opening, so request ids never collide across reopens of the same conversation. */
  private readonly instance =
    `${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 10)}`;
  private markClosed!: () => void;
  private failClosed!: (error: unknown) => void;
  private readonly closedPromise = new Promise<void>((resolve, reject) => {
    this.markClosed = resolve;
    this.failClosed = reject;
  });
  private detachObserver: (() => void) | undefined;

  constructor(
    private readonly harness: Harness,
    private readonly conversation: Conversation,
    private readonly storageFile: string,
    private readonly owner: string,
    private readonly modelProvider: string | undefined,
  ) {
    this.controlProfile = {
      steer: "native",
      interruptGranularity: "turn",
      quotaEvents: false,
      backgroundWork: "client",
      failureSignals: "typed",
    };
  }

  /** Attach the projection before the first submission. */
  async start(): Promise<void> {
    const projector = new EventProjector(
      this.owner,
      this.modelProvider,
      (event) => {
        for (const listener of this.listeners) listener(event);
      },
      () => this.failure,
    );
    const observer: Observer<ConversationView> = {
      advance: (call) => {
        if (call.kind !== "value") return;
        const state = projector.advance(call.value);
        const wasBusy = this.busy;
        this.busy = state.busy;
        this.entries = state.entries;
        // Instructions served mid-turn wait for the idle boundary, as the
        // seam contract promises.
        if (wasBusy && !this.busy && this.pendingInstructions !== undefined) {
          void this.applyInstructions();
        }
      },
      end: () => {},
    };
    const observation = await this.harness.observeConversation(
      this.conversation.id,
      observer,
      context,
      { min: 200, max: 400 },
    );
    const state = projector.advance(observation.value);
    this.busy = state.busy;
    this.entries = state.entries;
    this.detachObserver = observation.detach;
  }

  private readonly listeners = new Set<(event: SessionEvent) => void>();

  get sessionId(): string {
    return `durable:${this.storageFile}`;
  }

  resume(): SessionResume | undefined {
    return { backend: "pi", sessionFile: this.storageFile };
  }

  recordPath(): string | undefined {
    return this.storageFile;
  }

  modelRef(): { provider: string; id: string } | undefined {
    return this.model;
  }

  private model: { provider: string; id: string } | undefined;

  setModel(model: { provider: string; id: string } | undefined): void {
    this.model = model;
  }

  modelLabel(): string | undefined {
    return this.model ? `${this.model.provider}/${this.model.id}` : undefined;
  }

  isStreaming(): boolean {
    return this.busy;
  }

  subscribe(listener: (event: SessionEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * A prompt is a submission with a durable request id (the owner's lane
   * order when given, a counter otherwise), so a crash after admission
   * never loses or doubles it: re-admission of the same request id returns
   * the same submission. The promise settles once the input is placed,
   * as the seam expects of its prompt.
   */
  async prompt(text: string, images?: SessionImage[], order?: string): Promise<void> {
    if (this.disposed)
      throw new Error(
        "This conversation has ended." /* i18n-exempt: model-served text, English by the seam. */,
      );
    this.failure = undefined;
    this.promptSerial += 1;
    const requestId = order ?? `prompt:${this.owner}:${this.instance}:${this.promptSerial}`;
    const content = inputContent(text, images);
    await this.conversation.submit({ type: "input", content, requestId }, context);
  }

  /** Native steer: the input joins the running turn at its next round boundary. */
  async steer(text: string, images?: SessionImage[], order?: string): Promise<void> {
    if (this.disposed)
      throw new Error(
        "This conversation has ended." /* i18n-exempt: model-served text, English by the seam. */,
      );
    this.promptSerial += 1;
    const requestId = order ?? `steer:${this.owner}:${this.instance}:${this.promptSerial}`;
    await this.conversation.submit(
      { type: "input", content: inputContent(text, images), whenBusy: "steer", requestId },
      context,
    );
  }

  /**
   * pi-durable's inbox places steers in admission order at the boundary;
   * the prototype has no ahead-of-queue placement, so the app's own input
   * takes the same native steer.
   */
  async steerFirst(text: string, images?: SessionImage[]): Promise<void> {
    await this.steer(text, images);
  }

  /**
   * Steers the running turn never took, recovered from the conversation's
   * own inbox record: abort() snapshots them before pi-durable settles them
   * unanswered, since the seam's take is synchronous and the inbox is a
   * durable read. An abort raced by the turn's own end takes what the
   * snapshot holds; with no abort there is nothing to recover, as the
   * queued steer rides the next turn by pi-durable's own rule.
   */
  private undeliveredSteers: string[] = [];
  private steersTaken = false;

  takeUndeliveredSteers(): string[] {
    if (this.steersTaken) return [];
    this.steersTaken = true;
    const steers = this.undeliveredSteers;
    this.undeliveredSteers = [];
    return steers;
  }

  /** Snapshot the inbox's unanswered steer texts before an abort settles them. */
  private async snapshotUndeliveredSteers(): Promise<void> {
    try {
      const steers = await this.conversation.commit((tx) => {
        return tx.doc(InboxDoc, this.conversation.id).then((inbox) =>
          inbox.items
            .filter((item) => item.mode === "steer")
            .flatMap((item) => {
              if (item.mode !== "steer") return [];
              const content = item.content as unknown;
              if (typeof content === "string") return [content];
              if (!Array.isArray(content)) return [];
              return content
                .filter(
                  (part): part is { type: "text"; text: string } =>
                    typeof part === "object" &&
                    part !== null &&
                    (part as { type?: unknown }).type === "text",
                )
                .map((part) => part.text);
            }),
        );
      }, context);
      this.undeliveredSteers = steers.filter((text) => text.length > 0);
    } catch (error) {
      console.error("[durable-pi-session] could not read undelivered steers", error);
    }
  }

  setThinkingLevel(): void {
    // Per-turn thinking changes are a loadout change the prototype leaves
    // to a later slice; the spec's opening level is served in pi.agent.
  }

  reasoning(): undefined {
    return undefined;
  }

  /**
   * Served instructions change at the next idle boundary: pi.agent's
   * instructions section, which the harness patches into the transcript
   * positionally on the next request after the change.
   */
  private pendingInstructions: string | undefined;

  serveInstructions(instructions: { text: string; sha: string }): void {
    this.pendingInstructions = instructions?.text;
    // Never mid-turn, as the seam rules it: a busy turn keeps the pending
    // instructions, and the projection's busy-to-idle edge applies them.
    if (this.busy) return;
    void this.applyInstructions();
  }

  private async applyInstructions(): Promise<void> {
    const text = this.pendingInstructions;
    if (text === undefined || this.disposed) return;
    this.pendingInstructions = undefined;
    try {
      await this.conversation.configure({ instructions: text }, context);
    } catch (error) {
      console.error("[durable-pi-session] could not serve instructions", error);
    }
  }

  takeRenewal(): undefined {
    return undefined;
  }

  servedState(): undefined {
    return undefined;
  }

  async abort(failure?: string): Promise<void> {
    if (failure !== undefined) this.failure = failure;
    // The abort settles queued steers unanswered, so their text is read
    // first; the seam hands it back through takeUndeliveredSteers.
    await this.snapshotUndeliveredSteers();
    await this.conversation.abort(context);
  }

  async detach(): Promise<void> {}

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.detachObserver?.();
    void this.harness.close(context).then(this.markClosed, this.failClosed);
  }

  closed(): Promise<void> {
    return this.closedPromise;
  }
}

function inputContent(text: string, images?: SessionImage[]) {
  return [
    { type: "text" as const, text },
    ...(images ?? []).map((image) => ({
      type: "image" as const,
      data: image.data,
      mimeType: image.mimeType,
    })),
  ];
}

/** pi-durable's tool for one bound tool, with its per-tool replay decision. */
function durableToolOf(tool: BoundTool) {
  return defineTool({
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
    // Every host tool holds side effects the harness cannot see, so a crash
    // mid-call answers it with the typed interrupted error (the INF-3089
    // shape) instead of rerunning it blindly.
    replay: "unsafe",
    execute: async (args) => {
      const output = await tool.run(args as never);
      return {
        output: toolContent(output).map((part) =>
          part.type === "text"
            ? { type: "text" as const, text: part.text }
            : { type: "image" as const, data: part.data, mimeType: part.mimeType },
        ),
        details: (output.details ?? {}) as never,
      };
    },
  });
}

async function openDurableRolling(
  spec: SessionSpec,
  record: Extract<SessionSpec["shape"], { turns: "rolling" }>["record"],
  binding: Extract<SessionSpec["binding"], { backend: "pi" }>,
): Promise<ModelSession> {
  await mkdir(record.dir, { recursive: true });
  const storageFile = join(record.dir, DURABLE_STORAGE_NAME);
  // pi-durable storage is its own format: a resume token of the stock
  // backend's JSONL kind cannot open here, and the reverse.
  if (record.resume?.backend === "pi" && record.resume.sessionFile !== storageFile) {
    throw new Error(
      "The pi-durable prototype cannot resume a stock Pi session record; open a fresh conversation.",
    );
  }
  const storage = await openNodeSqliteStorage(storageFile);
  const registry = createRegistry();
  const tools: never[] = [];
  const appTools = spec.tools.map(durableToolOf);
  if (spec.builtins === "coding" && !spec.fenced) {
    // The coding set of the prototype is pi-durable's own read/write/edit/
    // bash, each with its replay decision: read may rerun, the rest may not.
    for (const builtin of CodingTools.tools ?? []) {
      tools.push({ ...builtin, replay: replayOf(builtin.name) } as never);
    }
  }
  registry.install(
    defineExtension({
      name: "infinitary",
      tools: [...(tools as never[]), ...appTools] as never[],
    }),
  );
  const request = spec.bounds?.request;
  const compactionRule =
    typeof spec.compaction === "function" ? spec.compaction() : spec.compaction;
  // The spec's app-owned ceiling is the harness's own reserve: a request
  // compacts once the context passes `contextWindow - reserveTokens`, so the
  // ceiling translates directly, per model. pi-durable stays the one owner
  // of compaction; only its input comes from the spec.
  const compactionSettings =
    compactionRule?.maxContextTokens !== undefined && spec.model
      ? (() => {
          const model = binding.runtime.getModel(spec.model.provider, spec.model.id);
          if (!model) return { backgroundTokens: 0 };
          const reserve = Math.max(1, model.contextWindow - compactionRule.maxContextTokens);
          // What a summary keeps verbatim stays inside the ceiling as well.
          return {
            reserveTokens: reserve,
            keepRecentTokens: Math.max(1, Math.floor(compactionRule.maxContextTokens / 2)),
            backgroundTokens: 0,
          };
        })()
      : undefined;
  const harness = await Harness.open(
    storage,
    {
      models: binding.runtime,
      registry,
      settings: {
        retry: {
          enabled: true,
          maxRetries: request?.retries ?? 2,
          baseDelayMs: 1000,
        },
        // One owner each: compaction is pi-durable's own, configured from
        // the spec's rule; the model-turn cap is the native maxTurns.
        ...(compactionSettings ? { compaction: compactionSettings } : {}),
      },
    },
    context,
  );
  const root = await harness.root(context, {
    agent: {
      ...(spec.model ? { model: { provider: spec.model.provider, modelId: spec.model.id } } : {}),
      instructions: [spec.instructions.base, spec.instructions.served?.text]
        .filter(Boolean)
        .join("\n\n"),
      cwd: spec.cwd,
      ...(spec.thinking.level !== "off" ? { thinkingLevel: spec.thinking.level } : {}),
      ...(request?.maxModelTurns !== undefined && request.maxModelTurns > 0
        ? { maxTurns: request.maxModelTurns }
        : {}),
    },
  });
  harness.resume();
  const session = new DurablePiSession(
    harness,
    root,
    storageFile,
    spec.owner,
    spec.model?.provider,
  );
  session.setModel(spec.model);
  await session.start();
  if (spec.instructions.served) session.serveInstructions(spec.instructions.served);
  return session;
}

/**
 * The pi-durable prototype factory: same seam, same control profile as the
 * stock Pi factory, rolling sessions only. Wired nowhere in the host yet;
 * tests open it directly.
 */
export function createDurablePiSessionFactory(deps: PiSessionDeps): SessionFactory {
  void deps;
  const controlProfile: ControlProfile = {
    steer: "native",
    interruptGranularity: "turn",
    quotaEvents: false,
    backgroundWork: "client",
    failureSignals: "typed",
  };
  const backend: SessionBackend = "pi";
  return {
    backend,
    controlProfile,
    open: async (spec) => {
      if (spec.machine !== LOCAL_MACHINE_ID) {
        throw new Error(`A pi-durable session cannot run on machine ${spec.machine}.`);
      }
      if (spec.binding.backend !== "pi") {
        throw new Error(`A pi-durable session cannot serve a ${spec.binding.backend} binding.`);
      }
      if (!admits(controlProfile, spec.needs)) {
        throw new Error("A pi-durable session cannot steer the way this session needs.");
      }
      if (spec.shape.turns !== "rolling") {
        throw new Error("The pi-durable prototype serves rolling sessions only.");
      }
      if (spec.model && isCustomApiProvider(spec.model.provider)) {
        // Custom connections ride request transforms the prototype has not
        // mapped; refuse rather than serve them half.
        throw new Error("The pi-durable prototype does not serve custom API providers yet.");
      }
      const binding = spec.binding;
      if (binding.backend !== "pi") throw new Error("unreachable");
      return openDurableRolling(spec, spec.shape.record, binding);
    },
  };
}
