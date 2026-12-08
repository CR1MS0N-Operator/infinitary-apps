import { createHash } from "node:crypto";

/**
 * The crewmate's live turn bill (the footer a crewmate reads on each new
 * dynamic message): turn count, context size, cache-hit share, cumulative
 * cost and the last request's duration, in one short line.
 *
 * It is appended in memory at the convert-to-LLM boundary, never to the
 * session record: the durable transcript and every replay or compaction
 * read the exact messages Pi persisted, while the model sees the bill only
 * on a message that enters its context new - a tool result or a steer.
 * A message already sent in an earlier request is never re-annotated, so
 * the shared leading bytes of consecutive requests stay identical and the
 * provider's prompt-cache prefix survives (`annotate` keys its freeze on
 * the message's content: Pi rebuilds its transcript objects between
 * requests, so object identity cannot anchor it).
 *
 * Crewmates only: the crewmate preset opts its spec in (`liveTurnBill`),
 * so neither the first mate's own conversation nor a one-shot ever carries
 * these counters, and nothing reaches a window a person reads.
 */

/** What one completed model turn measured, as Pi's assistant message carries it. */
export type TurnBillSample = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  cost: number | undefined;
  durationMs: number | undefined;
};

export type TurnBillState = {
  /** Model turns answered in this conversation since it opened. */
  turns: number;
  /** Every cost the conversation's turns reported, summed; never reset. */
  totalCost: number;
  /** The last completed turn's prompt size (input plus cache reads and writes). */
  contextTokens: number | undefined;
  /** The last completed turn's cache-hit share of its prompt, 0..1. */
  cacheHitShare: number | undefined;
  /** The last completed turn's measured cost. */
  lastCost: number | undefined;
  /** The last completed turn's duration in milliseconds. */
  lastDurationMs: number | undefined;
};

export function emptyTurnBill(): TurnBillState {
  return {
    turns: 0,
    totalCost: 0,
    contextTokens: undefined,
    cacheHitShare: undefined,
    lastCost: undefined,
    lastDurationMs: undefined,
  };
}

/**
 * Read one turn_end's assistant message into a sample. Counts the provider
 * never measured stay absent: zero defaults on the wire are Pi's, not the
 * provider's, and a bill that pretends they were measured would mislead the
 * self-regulation it exists for.
 */
export function turnBillSampleOf(message: unknown): TurnBillSample | undefined {
  if (!message || typeof message !== "object") return undefined;
  const usage = (message as { usage?: unknown }).usage;
  if (!usage || typeof usage !== "object") return undefined;
  const counts = usage as {
    input?: unknown;
    output?: unknown;
    cacheRead?: unknown;
    cacheWrite?: unknown;
    cost?: { total?: unknown } | unknown;
  };
  const tokens = (value: unknown) =>
    typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
  const costTotal = (counts.cost as { total?: unknown } | undefined)?.total;
  const durationMs = (message as { durationMs?: unknown }).durationMs;
  const stopReason = (message as { stopReason?: unknown }).stopReason;
  // A failed or cut turn's partial counts misstate both cache and cost.
  if (stopReason === "error" || stopReason === "aborted") return undefined;
  return {
    inputTokens: tokens(counts.input),
    outputTokens: tokens(counts.output),
    cacheReadTokens: tokens(counts.cacheRead),
    cacheWriteTokens: tokens(counts.cacheWrite),
    cost:
      typeof costTotal === "number" && Number.isFinite(costTotal) && costTotal >= 0
        ? costTotal
        : undefined,
    durationMs:
      typeof durationMs === "number" && Number.isFinite(durationMs) && durationMs >= 0
        ? durationMs
        : undefined,
  };
}

/** Fold one completed turn into the bill. */
export function noteTurnBillTurn(state: TurnBillState, sample: TurnBillSample): void {
  state.turns += 1;
  if (sample.cost !== undefined) state.totalCost += sample.cost;
  // Pi's own accounting counts a prompt as input plus cache reads and
  // writes (`dist/models.js`): a cold cache after compaction is all write
  // and no read, and leaving writes out would understate the prompt exactly
  // when a crewmate most needs its size.
  state.contextTokens = sample.inputTokens + sample.cacheReadTokens + sample.cacheWriteTokens;
  state.cacheHitShare =
    state.contextTokens > 0 ? sample.cacheReadTokens / state.contextTokens : undefined;
  state.lastCost = sample.cost;
  state.lastDurationMs = sample.durationMs;
}

function compactTokens(tokens: number): string {
  if (tokens >= 1000) {
    const thousands = tokens / 1000;
    if (thousands >= 100 || thousands % 1 === 0) return `${Math.round(thousands)}k`;
    return `${thousands.toFixed(1)}k`;
  }
  return String(tokens);
}

function compactCost(dollars: number): string {
  if (dollars === 0) return "$0";
  if (dollars < 0.001) return "<$0.001";
  if (dollars < 1) return `$${dollars.toFixed(3)}`;
  return `$${dollars.toFixed(2)}`;
}

function compactDuration(ms: number): string {
  const seconds = ms / 1000;
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds - minutes * 60);
  return `${minutes}m${rest > 0 ? `${rest}s` : ""}`;
}

/**
 * The one line the bill appends, kept near twenty tokens: `[turn 12 · ctx
 * 41.2k · cache 87% · cost $0.231 · last 9s]`. Before the first turn
 * answered, the counts it would invent stay out: `[turn 0]`.
 */
export function turnBillLine(state: TurnBillState): string {
  // i18n-exempt: served to a crewmate, a model, never shown to a person
  if (state.turns === 0) return "[turn 0]";
  // i18n-exempt: served to a crewmate, a model, never shown to a person
  const parts = [`turn ${state.turns}`];
  // i18n-exempt: served to a crewmate, a model, never shown to a person
  if (state.contextTokens !== undefined) parts.push(`ctx ${compactTokens(state.contextTokens)}`);
  // i18n-exempt: served to a crewmate, a model, never shown to a person
  if (state.cacheHitShare !== undefined)
    parts.push(`cache ${Math.round(state.cacheHitShare * 100)}%`);
  // i18n-exempt: served to a crewmate, a model, never shown to a person
  parts.push(`cost ${compactCost(state.totalCost)}`);
  // i18n-exempt: served to a crewmate, a model, never shown to a person
  if (state.lastDurationMs !== undefined)
    parts.push(`last ${compactDuration(state.lastDurationMs)}`);
  return `[${parts.join(" · ")}]`;
}

type TextPart = { type: string; text: string };

function textOf(content: unknown): TextPart | undefined {
  if (!Array.isArray(content)) return undefined;
  const part = content.find(
    (entry) => entry && typeof entry === "object" && (entry as { type?: unknown }).type === "text",
  ) as TextPart | undefined;
  return part && typeof part.text === "string" ? part : undefined;
}

function appendToCopy(message: Record<string, unknown>, line: string): Record<string, unknown> {
  const content = message.content;
  if (!Array.isArray(content)) return message;
  // The last text part only: one bill per message, never one per part.
  let at = -1;
  for (let index = content.length - 1; index >= 0; index--) {
    const part = content[index];
    if (part && typeof part === "object" && (part as { type?: unknown }).type === "text") {
      at = index;
      break;
    }
  }
  if (at < 0) return message;
  const copy = content.slice();
  const part = copy[at] as { text?: string };
  copy[at] = { ...(part as object), text: `${part.text ?? ""}\n${line}` };
  return { ...message, content: copy };
}

/**
 * Whether a message is dynamic input the bill belongs on: user text and
 * tool results. Assistant messages, system prompt patches and compaction
 * summaries Pi rewrites keep their bytes - they are either static history
 * or generated content the bill would only clutter.
 */
function isDynamic(role: unknown): boolean {
  return role === "user" || role === "toolResult";
}

function stableKeyOf(message: { role?: unknown; content?: unknown }): string {
  // Canonical enough for Pi's rebuilds: role plus each content part in
  // order, with object keys sorted so a rebuilt part hashes the same.
  const canonical = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === "object") {
      const sorted: Record<string, unknown> = {};
      for (const key of Object.keys(value as object).sort()) {
        sorted[key] = canonical((value as Record<string, unknown>)[key]);
      }
      return sorted;
    }
    return value;
  };
  // Hashed, so a map key costs one digest however large the tool output:
  // keying on the canonical text itself would duplicate every annotated
  // message in memory for as long as the session lives.
  return createHash("sha256")
    .update(JSON.stringify([message.role, canonical(message.content)]))
    .digest("hex");
}

/**
 * The turn bill a Pi rolling session carries. Pi rebuilds its transcript
 * message objects between requests, so object identity cannot anchor the
 * annotation: the freeze keys on the message's content instead. A dynamic
 * message's footer is written once, frozen at the bill that stood when the
 * message first entered the conversation, and every later pass rebuilds
 * the same copy from that frozen line. The bytes a provider's cache holds
 * therefore never change under a message that was already sent, whatever
 * the bill reads now - and a continuation transport that diffs one
 * request's input against the last still sees the shared prefix intact.
 *
 * Two messages with byte-identical content share one freeze: either copy
 * of a repeated input reads the bill of the first, which the cache
 * invariant already prefers over freshness.
 *
 * `seed` marks a conversation's opening transcript plain: history a resumed
 * session restored was already sent bare, so annotating it now would only
 * cost cache without telling the model anything it cannot read from the
 * next footer.
 */
export class TurnBill {
  private readonly state = emptyTurnBill();
  /** Content key -> the footer line frozen when that content first entered, or null for bare forever. */
  private readonly frozen = new Map<string, string | null>();
  /** Restored history and non-dynamic input, which pass bare forever. */
  private readonly plain = new Set<string>();

  /** Mark the transcript restored at open as already placed. */
  seed(messages: readonly unknown[]): void {
    for (const message of messages) {
      if (message && typeof message === "object") {
        const typed = message as { role?: unknown; content?: unknown };
        this.plain.add(stableKeyOf(typed));
        // A resumed conversation counts on from its restored turns: the
        // footer reads as the conversation's cumulative bill, not a
        // segment's, so a crewmate that already spent $2 does not read
        // "cost $0.03" after a resume.
        if (typed.role === "assistant") {
          const sample = turnBillSampleOf(message);
          if (sample) noteTurnBillTurn(this.state, sample);
        }
      }
    }
  }

  /** One completed turn's measurement, from its turn_end message. */
  noteTurnEnd(message: unknown): void {
    const sample = turnBillSampleOf(message);
    if (sample) noteTurnBillTurn(this.state, sample);
  }

  /** The current line, for tests and the fold's own readers. */
  line(): string {
    return turnBillLine(this.state);
  }

  /**
   * Append the bill to each new dynamic message, frozen at first sight.
   * Messages that need no copy pass by identity, so a caller comparing
   * shared prefixes byte for byte sees no change under any of them.
   */
  annotate<T>(messages: readonly T[]): T[] {
    return messages.map((message) => {
      if (!message || typeof message !== "object") return message;
      const typed = message as { role?: unknown; content?: unknown };
      if (!isDynamic(typed.role) || !textOf(typed.content)) return message;
      const key = stableKeyOf(typed);
      if (this.plain.has(key)) return message;
      let line = this.frozen.get(key);
      if (line === undefined) {
        // Before the first turn completed the bill carries no measurement,
        // so input that enters then - the opening brief above all - stays
        // bare forever rather than wearing a contentless counter.
        line = this.state.turns === 0 ? null : this.line();
        this.frozen.set(key, line);
      }
      if (line === null) return message;
      return appendToCopy(message as Record<string, unknown>, line) as T;
    });
  }
}
