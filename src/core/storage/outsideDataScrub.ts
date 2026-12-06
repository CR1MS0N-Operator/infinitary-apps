import { fencedSpans, fenceReminder } from "@shared/outsideData";

/**
 * Replacing the words from outside a saved record holds, once they are due
 * to go (INF-952; docs/task-retention.md, "Words from outside"). Each span
 * the integrations fenced (`@shared/outsideData`) carries its label and when
 * it was read, so a pass finds it wherever it was saved - a model's tool
 * result, the Claude client's copy of it, a rule's prompt - and puts a short
 * note in its place. Only the span goes: the line, the conversation and
 * every other word stay as they were.
 *
 * Words read before the fence existed carry no mark. A conversation still
 * shows the call that fetched them - the first mate's `use_integration`,
 * or a crewmate's `infinitary-integrations-axi call` - so the result of
 * such a call goes whole (`LegacyCalls`), dated by its own line.
 */

/** Whether a label's words read at `at` are due to go. */
export type DueSpan = (label: string, at: number) => boolean;

export type ScrubRule = {
  due: DueSpan;
  /** What stands where a label's words were. */
  note: (label: string) => string;
  /**
   * Every label `due` can answer yes for, when the rule knows them. A saved
   * line holding none of their marks has nothing due, so a pass reads only
   * the lines that hold one rather than every line with a `[[` in it.
   */
  labels?: readonly string[];
};

/**
 * What a saved line holding a due span must contain, written as it is
 * saved: a mark's characters are none JSON escapes. Undefined when the rule
 * names no labels, so any line with a `[[` may hold one.
 */
function fenceMarks(rule: ScrubRule): string[] | undefined {
  return rule.labels?.flatMap((label) => [`[[${label} fence=`, `[[/${label} fence=`]);
}

/**
 * The calls that fetched a label's words before they were fenced: any
 * integration name or id the label's integrations answered to, lowercased.
 */
export type LegacyCalls = { label: string; names: readonly string[] };

/** A closing mark, for an answer cut before its opening one (`tail`, a shell's truncation). */
const CLOSING = /\[\[\/([a-z][a-z0-9-]*) fence=([0-9a-f]{16})\]\]/g;

/**
 * Where a tool result names the call it answers - Pi's `toolCallId`, the
 * Claude client's `tool_use_id` - with the id as its JSON string.
 */
const ANSWERED_CALL = /"(?:toolCallId|tool_use_id)"\s*:\s*("(?:[^"\\]|\\.)*")/g;

/** The integrations command a crewmate calls an action through (`src/core/axi/integrationCommands.ts`). */
const COMMAND_CALL = /infinitary-integrations-axi\s+call\s+(?:'([^']*)'|"([^"]*)"|([^\s'"]+))/g;

/** What one rewrite did: the text after it, and how many spans and results it replaced. */
export type Scrubbed<T> = { value: T; replaced: number };

/**
 * The text with every due span replaced by its label's note. A closing mark
 * whose opening the text does not hold - the answer was cut before it -
 * takes everything before it, read no later than `cutAt`.
 */
export function scrubText(text: string, rule: ScrubRule, cutAt: number): Scrubbed<string> {
  if (!text.includes("[[")) return { value: text, replaced: 0 };
  const spans = fencedSpans(text);
  let out = "";
  let from = 0;
  let replaced = 0;
  const firstOpening = spans[0]?.start ?? text.length;
  let cut: { label: string; value: string; end: number } | undefined;
  for (const found of text.slice(0, firstOpening).matchAll(CLOSING)) {
    const [mark, label = "", value = ""] = found;
    cut = { label, value, end: found.index + mark.length };
  }
  if (cut && rule.due(cut.label, cutAt)) {
    out = rule.note(cut.label);
    from = afterReminder(text, cut.end, cut.label, cut.value);
    replaced += 1;
  }
  for (const span of spans) {
    if (span.start < from || !rule.due(span.label, span.at)) continue;
    const start = beforeReminder(text, from, span.start, span.label, span.value);
    out += text.slice(from, start) + rule.note(span.label);
    from = span.closed ? afterReminder(text, span.end, span.label, span.value) : span.end;
    replaced += 1;
  }
  if (replaced === 0) return { value: text, replaced: 0 };
  return { value: out + text.slice(from), replaced };
}

/**
 * The text with every fenced span replaced, whatever its kind or age, for a
 * copy of a crewmate's steer that keeps none: its timeline line, and the
 * first mate's notice of news a parked task got, whose overflow file no
 * pass visits (docs/automation.md, "A rule that ends a hold"). The words
 * stay only in the crewmate's conversation, which the pass cleans.
 */
export function withoutOutsideWords(text: string, at: number): string {
  return scrubText(
    text,
    {
      due: () => true,
      note: (label) => `[${label} words from outside, kept only in the crewmate's conversation]`,
    },
    at,
  ).value;
}

/** Before the line that names a whole answer's fence, when it leads the opening mark. */
function beforeReminder(
  text: string,
  from: number,
  start: number,
  label: string,
  value: string,
): number {
  const reminder = `${fenceReminder(label, value)}\n`;
  const at = start - reminder.length;
  return at >= from && text.startsWith(reminder, at) ? at : start;
}

/** Past the line that names a whole answer's fence, when it follows the closing mark. */
function afterReminder(text: string, end: number, label: string, value: string): number {
  const reminder = `\n${fenceReminder(label, value)}`;
  return text.startsWith(reminder, end) ? end + reminder.length : end;
}

export function scrubValue(value: unknown, rule: ScrubRule, cutAt: number): Scrubbed<unknown> {
  if (typeof value === "string") return scrubText(value, rule, cutAt);
  if (Array.isArray(value)) {
    let replaced = 0;
    const next = value.map((item) => {
      const done = scrubValue(item, rule, cutAt);
      replaced += done.replaced;
      return done.value;
    });
    return replaced ? { value: next, replaced } : { value, replaced: 0 };
  }
  if (value && typeof value === "object") {
    let replaced = 0;
    const next: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      const done = scrubValue(item, rule, cutAt);
      replaced += done.replaced;
      next[key] = done.value;
    }
    return replaced ? { value: next, replaced } : { value, replaced: 0 };
  }
  return { value, replaced: 0 };
}

type Entry = Record<string, unknown>;

function record(value: unknown): Entry | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Entry) : undefined;
}

/** When a saved line was written: Pi's and the Claude client's ISO `timestamp`. */
function lineTime(entry: Entry, fallback: number): number {
  const at = typeof entry.timestamp === "string" ? Date.parse(entry.timestamp) : Number.NaN;
  return Number.isFinite(at) ? at : fallback;
}

/** The tool calls a line's assistant message made: Pi's `toolCall` and the Claude client's `tool_use`. */
function toolCalls(entry: Entry): { id: string; name: string; input: Entry | undefined }[] {
  const message = record(entry.message);
  if (message?.role !== "assistant" || !Array.isArray(message.content)) return [];
  return message.content.flatMap((block) => {
    const call = record(block);
    if (!call || (call.type !== "toolCall" && call.type !== "tool_use")) return [];
    if (typeof call.id !== "string" || typeof call.name !== "string") return [];
    return [{ id: call.id, name: call.name, input: record(call.arguments ?? call.input) }];
  });
}

function fetchedFrom(
  call: { name: string; input: Entry | undefined },
  names: Set<string>,
): boolean {
  if (call.name === "use_integration" || call.name.endsWith("__use_integration")) {
    return typeof call.input?.name === "string" && names.has(call.input.name.toLowerCase());
  }
  const command = call.input?.command;
  if (typeof command !== "string") return false;
  for (const found of command.matchAll(COMMAND_CALL)) {
    const name = found[1] ?? found[2] ?? found[3] ?? "";
    if (names.has(name.toLowerCase())) return true;
  }
  return false;
}

/**
 * Whether a saved line answers one of the calls collected so far, read
 * without parsing it: a result goes only when its call fetched the label's
 * words, and most results in a conversation answer other calls.
 */
function answersCollected(line: string, legacy: readonly { ids: Set<string> }[]): boolean {
  for (const found of line.matchAll(ANSWERED_CALL)) {
    let id: unknown;
    try {
      id = JSON.parse(found[1] ?? "");
    } catch {
      continue;
    }
    if (typeof id === "string" && legacy.some((calls) => calls.ids.has(id))) return true;
  }
  return false;
}

function replacedResult(entry: Entry, ids: Set<string>, note: string): Entry | undefined {
  const message = record(entry.message);
  if (!message) return undefined;
  // Pi: one message per result.
  if (message.role === "toolResult" && typeof message.toolCallId === "string") {
    if (!ids.has(message.toolCallId)) return undefined;
    return { ...entry, message: { ...message, content: [{ type: "text", text: note }] } };
  }
  // The Claude client: result blocks in a user line, and its own copy beside them.
  if (message.role !== "user" || !Array.isArray(message.content)) return undefined;
  let hit = false;
  const content = message.content.map((block) => {
    const result = record(block);
    if (result?.type !== "tool_result" || typeof result.tool_use_id !== "string") return block;
    if (!ids.has(result.tool_use_id)) return block;
    hit = true;
    return { ...result, content: note };
  });
  if (!hit) return undefined;
  const next: Entry = { ...entry, message: { ...message, content } };
  if ("toolUseResult" in entry) next.toolUseResult = replacedCopy(entry.toolUseResult, note);
  return next;
}

/** The Claude client's own copy of a result: its output words replaced, its flags kept. */
function replacedCopy(copy: unknown, note: string): unknown {
  if (typeof copy === "string") return note;
  if (Array.isArray(copy)) return [{ type: "text", text: note }];
  const fields = record(copy);
  if (!fields) return copy;
  const next: Entry = { ...fields };
  for (const key of ["stdout", "stderr", "content", "text", "output"])
    if (typeof next[key] === "string" && next[key] !== "") next[key] = key === "stdout" ? note : "";
  return next;
}

/** What ends each whole line of a saved JSONL record. */
const NEWLINE = 0x0a;

/** What every fenced span holds, and every call that fetched words before the fence, as bytes. */
export const FENCE_HINT = Buffer.from("[[");
export const CALL_HINTS = [
  Buffer.from("use_integration"),
  Buffer.from("infinitary-integrations-axi"),
];

/**
 * About how many bytes of a saved JSONL record one step decodes and reads:
 * a few milliseconds of main-thread work, where a first mate's whole
 * conversation runs to tens of megabytes.
 */
export const JSON_LINE_STEP_BYTES = 1 << 20;

/**
 * A saved JSONL record's whole lines, a step of about
 * `JSON_LINE_STEP_BYTES` at a time: `from` is where a step's first line
 * starts and `to` is past its last newline, a byte no UTF-8 character holds
 * inside it, so each step decodes on its own. The text after the record's
 * last newline is a line still being written and is never read.
 */
export function* jsonLineSteps(bytes: Buffer): Generator<{ from: number; to: number }> {
  const end = bytes.lastIndexOf(NEWLINE) + 1;
  for (let from = 0; from < end; ) {
    const to = bytes.indexOf(NEWLINE, Math.min(from + JSON_LINE_STEP_BYTES, end - 1)) + 1;
    yield { from, to };
    from = to;
  }
}

/**
 * Reading a saved JSONL record's whole lines in order, a step at a time: a
 * call that fetched a label's words before the fence is remembered until
 * its result comes.
 */
export class JsonLineScrub {
  private readonly legacy: { label: string; names: Set<string>; ids: Set<string> }[];
  private readonly marks: string[] | undefined;
  private collected = false;

  constructor(
    private readonly rule: ScrubRule,
    private readonly at: number,
    legacy: readonly LegacyCalls[] = [],
  ) {
    this.legacy = legacy.map((calls) => ({
      label: calls.label,
      names: new Set(calls.names.map((name) => name.toLowerCase())),
      ids: new Set<string>(),
    }));
    this.marks = fenceMarks(rule);
  }

  /**
   * One step's lines, as their bytes up to its last newline: each line with
   * something due replaced, by its place in the step, or undefined when no
   * line is. A step holding no mark, no call and no awaited result is never
   * decoded.
   */
  step(bytes: Buffer): { lines: Map<number, string>; replaced: number } | undefined {
    const watchesCalls = this.legacy.length > 0 && CALL_HINTS.some((hint) => bytes.includes(hint));
    if (!this.collected && !watchesCalls && !bytes.includes(FENCE_HINT)) return undefined;
    const lines = new Map<number, string>();
    let replaced = 0;
    for (const [index, line] of bytes.toString("utf8").split("\n").entries()) {
      const done = this.line(line, watchesCalls);
      if (done.replaced === 0) continue;
      lines.set(index, done.value);
      replaced += done.replaced;
    }
    return replaced ? { lines, replaced } : undefined;
  }

  /** One whole line, without its newline, with what is due in it replaced. */
  private line(line: string, watchesCalls: boolean): Scrubbed<string> {
    const unchanged = { value: line, replaced: 0 };
    const rule = this.rule;
    const legacy = this.legacy;
    const marks = this.marks;
    const marked =
      line.includes("[[") && (marks === undefined || marks.some((mark) => line.includes(mark)));
    // A call that fetched a label's words names `use_integration` or the
    // integrations command; a result is read only once such a call was collected.
    const calling =
      watchesCalls &&
      (line.includes("use_integration") || line.includes("infinitary-integrations-axi"));
    const callish =
      calling ||
      (this.collected &&
        (line.includes("toolResult") || line.includes("tool_result")) &&
        answersCollected(line, legacy));
    if (!marked && !callish) return unchanged;
    let entry: Entry | undefined;
    try {
      entry = record(JSON.parse(line));
    } catch {
      return unchanged;
    }
    if (!entry) return unchanged;
    const at = lineTime(entry, this.at);
    let next = entry;
    let count = 0;
    if (callish) {
      for (const calls of legacy) {
        for (const call of toolCalls(entry))
          if (fetchedFrom(call, calls.names)) {
            calls.ids.add(call.id);
            this.collected = true;
          }
        if (calls.ids.size === 0 || !rule.due(calls.label, at)) continue;
        // A fenced answer goes span by span below, with the rest of its result kept.
        if (line.includes(`[[${calls.label} fence=`) || line.includes(`[[/${calls.label} fence=`))
          continue;
        const result = replacedResult(next, calls.ids, rule.note(calls.label));
        if (result) {
          next = result;
          count += 1;
        }
      }
    }
    if (marked || count > 0) {
      const done = scrubValue(next, rule, at);
      next = done.value as Entry;
      count += done.replaced;
    }
    return count === 0 ? unchanged : { value: JSON.stringify(next), replaced: count };
  }
}

/**
 * A saved JSONL record with its due words replaced. A line that changes is
 * written again; every other line, and a last line not yet ended, stays
 * byte for byte.
 */
export function scrubJsonLines(
  bytes: Buffer,
  rule: ScrubRule,
  options: { at: number; legacy?: readonly LegacyCalls[] },
): Scrubbed<Buffer> {
  const steps = scrubJsonLineSteps(bytes, rule, options);
  for (;;) {
    const next = steps.next();
    if (next.done) return next.value;
  }
}

/** `scrubJsonLines`, pausing after each step so its caller can let other work run. */
export function* scrubJsonLineSteps(
  bytes: Buffer,
  rule: ScrubRule,
  options: { at: number; legacy?: readonly LegacyCalls[] },
): Generator<void, Scrubbed<Buffer>, void> {
  const scrub = new JsonLineScrub(rule, options.at, options.legacy);
  const parts: Buffer[] = [];
  let kept = 0;
  let replaced = 0;
  for (const { from, to } of jsonLineSteps(bytes)) {
    const done = scrub.step(bytes.subarray(from, to - 1));
    if (done) {
      let line = 0;
      let start = from;
      // Only a changed line's bytes are written again: the app's copy of a
      // Claude transcript is rewritten apart from the client's and stays a
      // byte prefix of it only while each line's bytes depend on that line alone.
      for (const [index, value] of done.lines) {
        for (; line < index; line += 1) start = bytes.indexOf(NEWLINE, start) + 1;
        parts.push(bytes.subarray(kept, start), Buffer.from(value));
        kept = bytes.indexOf(NEWLINE, start);
      }
      replaced += done.replaced;
    }
    yield;
  }
  if (replaced === 0) return { value: bytes, replaced: 0 };
  parts.push(bytes.subarray(kept));
  return { value: Buffer.concat(parts), replaced };
}
