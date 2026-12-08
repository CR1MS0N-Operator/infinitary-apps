/**
 * In-memory pruning of old, bulky tool results: the request carries a short
 * stub in their place, and the conversation Pi saved keeps every result
 * whole (docs/architecture.md, D2). Nothing is ever restored - once a result
 * is pruned its stub stays for the rest of the session - because a prefix
 * that changes back and forth is a prefix the prompt cache cannot keep.
 *
 * The request's prefix is what a prompt cache holds, so a prune costs one
 * re-read of it. It happens only when the cache is cold anyway (no request
 * yet, a pause past its lifetime, a model switch, or a compaction just done)
 * or when what it frees is at least a fifth of the prompt, and never more
 * often than once per `PRUNE_COOLDOWN_REQUESTS` requests. The policy is
 * INA2-71's approved plan.
 */

/** The newest tool results kept whole. */
export const PRUNE_KEPT_RESULTS = 6;
/** Everything in the newest user turns is kept, tool results included. */
export const PRUNE_KEPT_USER_TURNS = 3;
/** A shorter result is not worth losing. */
export const PRUNE_MIN_CHARS = 2_000;
/** What a stubbed result's text may take: its tool name and size, and how to get it again. */
export const PRUNE_STUB_CHARS = 150;
/** Tool results are pruned down to this share of their original bytes. */
export const PRUNE_RETAINED_SHARE = 0.4;
/** Below this prompt size pruning is not worth a cache miss. */
export const PRUNE_MIN_PROMPT_TOKENS = 60_000;
/** A warm cache is given up only for this share of the prompt, or more. */
export const PRUNE_MIN_FREED_SHARE = 0.2;
/** Requests between two prunes, so one conversation prunes at most this often. */
export const PRUNE_COOLDOWN_REQUESTS = 8;

/** The custom entry a prune leaves: its ids, bytes and why it was done. */
export const PRUNE_ENTRY = "tool-output-prune";

/**
 * Whether the prompt cache a pause left is gone: a lifetime of "off" or one
 * already passed. Unknown facts are not cold, since a needless miss costs.
 */
export function cacheIsCold(facts: {
  lifetimeMs: number | "off" | undefined;
  lastRequestEndedAt: number | undefined;
  now: number;
}): boolean {
  if (facts.lifetimeMs === "off") return true;
  if (facts.lifetimeMs === undefined || facts.lastRequestEndedAt === undefined) return false;
  return facts.now - facts.lastRequestEndedAt > facts.lifetimeMs;
}

/**
 * Results the agent needs as state, never as output it can ask for again:
 * the app's task, knowledge, card, forge and secret tools.
 */
export function isExemptTool(toolName: string): boolean {
  return (
    toolName === "tasks" ||
    toolName.startsWith("task") ||
    toolName.startsWith("knowledge") ||
    toolName.endsWith("card") ||
    toolName.startsWith("forge") ||
    toolName.includes("secret")
  );
}

/** What one prune freed, for the session's own entry (`PRUNE_ENTRY`). */
export type PruneOutcome = {
  ids: string[];
  chars: number;
  freedTokens: number;
  reason: string;
  /** Later requests after which the freed tokens have paid for one re-read of the prefix. */
  breakEven: number;
};

export type PruneInput = {
  /** Tokens in the request's prefix: its messages, system prompt and tools. */
  promptTokens: number;
  /** The prompt cache is cold: nothing is lost by changing the prefix. */
  cacheCold: boolean;
  /** The call ids still running, whose results are not read yet. */
  running?: ReadonlySet<string>;
};

type MaskableMessage = {
  role?: unknown;
  toolName?: unknown;
  toolCallId?: unknown;
  content?: unknown;
  isError?: unknown;
};

function textChars(content: unknown): number {
  if (typeof content === "string") return content.length;
  if (!Array.isArray(content)) return 0;
  return content.reduce((total: number, block: unknown) => {
    if (!block || typeof block !== "object") return total;
    const typed = block as { type?: unknown; text?: unknown };
    return typed.type === "text" && typeof typed.text === "string"
      ? total + typed.text.length
      : total;
  }, 0);
}

/** The stub a pruned result carries: short, and the same on every later request. */
export function prunedResultText(toolName: string, chars: number): string {
  // i18n-exempt: served to the model, never shown
  const text = `[Pruned to save tokens: ${toolName} output, ${chars} characters. Run it again if you need it.]`;
  return text.length <= PRUNE_STUB_CHARS ? text : `${text.slice(0, PRUNE_STUB_CHARS - 1)}…`;
}

/**
 * One session's pruning state: the ids pruned so far, the request count, and
 * the facts that make a cache cold (a model switch, a compaction just done).
 */
export class ToolOutputPruning {
  private readonly pruned = new Set<string>();
  private requests = 0;
  private lastPruneRequest = -Infinity;
  private model: string | undefined;
  private modelSwitched = false;
  private compacted = false;

  /** The model this request runs on; a different one since the last request is a switch. */
  modelUsed(model: string | undefined): void {
    if (model !== undefined && this.model !== undefined && model !== this.model) {
      this.modelSwitched = true;
    }
    if (model !== undefined) this.model = model;
  }

  /** Pi compacted the conversation: its prefix was rewritten anyway. */
  compactedNow(): void {
    this.compacted = true;
  }

  /** The ids pruned so far, oldest first. */
  prunedIds(): string[] {
    return [...this.pruned];
  }

  /**
   * The messages to send, with old bulky results stubbed, and what the prune
   * freed when one happened. The input messages are never changed.
   */
  prune<M extends MaskableMessage>(
    messages: readonly M[],
    input: PruneInput,
  ): { messages: readonly M[]; outcome?: PruneOutcome } {
    this.requests += 1;
    const cold = input.cacheCold || this.modelSwitched || this.compacted;
    this.modelSwitched = false;
    this.compacted = false;

    // Everything in the newest user turns is kept: the model is working from it.
    let keptFrom = 0;
    let users = 0;
    for (let index = messages.length - 1; index >= 0; index--) {
      if (messages[index]?.role !== "user") continue;
      users += 1;
      if (users === PRUNE_KEPT_USER_TURNS) {
        keptFrom = index;
        break;
      }
    }
    let results = 0;
    for (let index = messages.length - 1; index >= 0; index--) {
      if (messages[index]?.role !== "toolResult") continue;
      results += 1;
      if (results === PRUNE_KEPT_RESULTS) {
        keptFrom = Math.min(keptFrom || index, index);
        break;
      }
    }

    let originalBytes = 0;
    for (const message of messages) {
      if (message.role === "toolResult") originalBytes += textChars(message.content);
    }
    const budget = Math.floor(originalBytes * PRUNE_RETAINED_SHARE);

    const stub = (message: M): M => ({
      ...message,
      content: [
        {
          type: "text",
          text: prunedResultText(
            typeof message.toolName === "string" ? message.toolName : "tool",
            textChars(message.content),
          ),
        },
      ],
    });

    // What was pruned before stays pruned, at the same stub.
    const kept = messages.map((message) =>
      message.role === "toolResult" && this.pruned.has(String(message.toolCallId))
        ? stub(message)
        : message,
    );

    if (input.promptTokens < PRUNE_MIN_PROMPT_TOKENS) return { messages: kept };
    if (this.requests - this.lastPruneRequest < PRUNE_COOLDOWN_REQUESTS) return { messages: kept };

    let retained = 0;
    const candidates: number[] = [];
    for (const [index, message] of messages.entries()) {
      if (message.role !== "toolResult") continue;
      const chars = textChars(message.content);
      const id = String(message.toolCallId);
      const already = this.pruned.has(id);
      retained += already
        ? prunedResultText(String(message.toolName ?? "tool"), chars).length
        : chars;
      if (already || index >= keptFrom) continue;
      if (message.isError === true) continue;
      if (isExemptTool(String(message.toolName ?? ""))) continue;
      if (input.running?.has(id)) continue;
      if (chars < PRUNE_MIN_CHARS) continue;
      candidates.push(index);
    }

    const freed: number[] = [];
    let freedChars = 0;
    for (const index of candidates) {
      if (retained <= budget) break;
      const message = messages[index] as M;
      const chars = textChars(message.content);
      const after = prunedResultText(String(message.toolName ?? "tool"), chars).length;
      retained -= chars - after;
      freedChars += chars - after;
      freed.push(index);
    }
    if (freed.length === 0) return { messages: kept };

    const freedTokens = Math.floor(freedChars / 4);
    const share = input.promptTokens > 0 ? freedTokens / input.promptTokens : 0;
    if (!cold && share < PRUNE_MIN_FREED_SHARE) return { messages: kept };

    for (const index of freed) this.pruned.add(String((messages[index] as M).toolCallId));
    this.lastPruneRequest = this.requests;
    const outcome: PruneOutcome = {
      ids: freed.map((index) => String((messages[index] as M).toolCallId)),
      chars: freedChars,
      freedTokens,
      // i18n-exempt: session telemetry read by the model and the logs, never shown
      reason: cold
        ? "the prompt cache was cold"
        : `it freed ${Math.round(share * 100)}% of the prompt`,
      breakEven: freedTokens > 0 ? Math.max(1, Math.ceil(input.promptTokens / freedTokens)) : 1,
    };
    return {
      messages: messages.map((message, index) => (freed.includes(index) ? stub(message) : message)),
      outcome,
    };
  }
}
