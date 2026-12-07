import { redactObserveText } from "../observe/redact";

/**
 * A crewmate session's record, drawn as the lines a mirror pane shows
 * (docs/rex-mirror.md, "What a pane shows"). The raw stream is the point: a
 * tool call's own arguments and its result's whole output, redacted of
 * secrets, never a typed summary of what the tool was called.
 *
 * A Claude session is read as the Pi dialect's entries first
 * (`readSession`, `readSessionDelta` in `storage/sessionReader.ts`), so one
 * renderer draws both.
 */

/**
 * Control characters in a session's text would run on the pane's terminal:
 * a tool's output can hold an escape sequence that clears the screen or
 * writes a status report of its own, and a mirror must show what happened
 * without letting the record act on the terminal that draws it. Every C0 and
 * C1 control but the newline and the tab goes, and a tab becomes spaces so a
 * line's shape survives.
 */
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this removes.
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g;

export function paneText(text: string): string {
  return redactObserveText(text).replace(CONTROL_CHARACTERS, "").replace(/\t/g, "    ");
}

/** A tool call's arguments, in the one line the pane shows for it. */
function argumentsLine(args: Record<string, unknown>): string {
  const command = args.command;
  if (typeof command === "string" && command.trim()) return command;
  const parts = Object.entries(args).map(([name, value]) => {
    const shown =
      typeof value === "string"
        ? value
        : JSON.stringify(value) === undefined
          ? ""
          : JSON.stringify(value);
    return `${name}=${shown}`;
  });
  return parts.join(" ");
}

/** One entry's lines, or none when the entry is not the conversation. */
export function renderEntry(entry: Record<string, unknown>): string[] {
  const type = typeof entry.type === "string" ? entry.type : "";
  // i18n-exempt: the pane's own text, drawn in a terminal the person watches in Rex
  if (type === "compaction") return ["⋯ context compacted"];
  const message =
    entry.message && typeof entry.message === "object"
      ? (entry.message as Record<string, unknown>)
      : null;
  if (!message) return [];
  const role = typeof message.role === "string" ? message.role : "";
  const content = message.content;

  if (role === "assistant") return assistantLines(content);
  if (role === "user") return userLines(content);
  if (role === "toolResult") return toolResultLines(message);
  if (role === "bashExecution") return bashExecutionLines(message);
  return [];
}

function parts(content: unknown): Record<string, unknown>[] {
  if (typeof content === "string") return [{ type: "text", text: content }];
  if (!Array.isArray(content)) return [];
  return content.filter(
    (part): part is Record<string, unknown> => Boolean(part) && typeof part === "object",
  );
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  return parts(content)
    .filter((part) => part.type === "text" && typeof part.text === "string")
    .map((part) => String(part.text))
    .join("\n");
}

function assistantLines(content: unknown): string[] {
  const lines: string[] = [];
  for (const part of parts(content)) {
    if (part.type === "text" && typeof part.text === "string") {
      const text = paneText(part.text).trim();
      if (text) lines.push(...text.split("\n").map((line) => `✻ ${line}`));
      continue;
    }
    if (part.type !== "toolCall" || typeof part.name !== "string") continue;
    const args =
      part.arguments && typeof part.arguments === "object"
        ? (part.arguments as Record<string, unknown>)
        : {};
    const shown = paneText(argumentsLine(args)).trim();
    lines.push(shown ? `▸ ${part.name}: ${shown}` : `▸ ${part.name}`);
  }
  return lines;
}

function userLines(content: unknown): string[] {
  const text = paneText(textOf(content)).trim();
  if (!text) return [];
  return text.split("\n").map((line) => `» ${line}`);
}

function toolResultLines(message: Record<string, unknown>): string[] {
  const name = typeof message.toolName === "string" ? message.toolName : "tool";
  const text = paneText(textOf(message.content));
  const isError = message.isError === true;
  const mark = isError ? "!" : " ";
  const body = text.replace(/\n+$/, "");
  // i18n-exempt: the pane's own marks, drawn in a terminal the person watches in Rex
  const lines = body
    ? body.split("\n").map((line) => `  ${mark}${line}`)
    : [`  ${mark}(${name}: no output)`];
  // i18n-exempt: the pane's own marks, drawn in a terminal the person watches in Rex
  return isError ? [`✖ ${name} failed`, ...lines] : lines;
}

function bashExecutionLines(message: Record<string, unknown>): string[] {
  const command = typeof message.command === "string" ? message.command : "";
  const output = typeof message.output === "string" ? message.output : "";
  const failed = typeof message.exitCode === "number" && message.exitCode !== 0;
  const lines = command.trim() ? [`▸ bash: ${paneText(command).trim()}`] : [];
  const body = paneText(output).replace(/\n+$/, "");
  // i18n-exempt: the pane's own mark, drawn in a terminal the person watches in Rex
  if (failed) lines.push("✖ bash failed");
  if (body) lines.push(...body.split("\n").map((line) => `  ${failed ? "!" : " "}${line}`));
  return lines;
}

/** The whole of a session's entries as one pane's text, oldest first. */
export function renderEntries(entries: readonly Record<string, unknown>[]): string[] {
  return entries.flatMap((entry) => renderEntry(entry));
}

/**
 * A status report in the terminal status protocol (OSC 7501), as a mirror
 * pane carries it. The protocol is what the Rex app's sidebar and activity
 * view read, and what `com.superlogical.terminal.program_status` answers.
 *
 * A program reports its own status, so the mirror reports on itself: the bytes
 * go into the pane's render stream and the pane program prints them.
 */
export function statusSequence(
  state: "idle" | "working" | "blocked" | "done" | "error",
  report: { message?: string; kind?: string; app?: string; progress?: number } = {},
): string {
  const fields = [`state=${state}`, `app=${report.app ?? "Infinitary"}`];
  if (report.kind) fields.push(`kind=${report.kind}`);
  if (typeof report.progress === "number") fields.push(`progress=${Math.round(report.progress)}`);
  if (report.message) {
    // One line, base64, exactly as the protocol's own sender does it.
    const message = report.message.replace(/[\r\n\t]/g, " ");
    fields.push(`msg=${Buffer.from(message, "utf8").toString("base64")}`);
  }
  return `\u001b]7501;${fields.join(":")}\u001b\\`;
}
