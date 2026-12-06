/**
 * Counts refused Infinitary app-tool calls in crewmate sessions for the weekly
 * reach audit (`docs/agents-reach.md`, "The weekly audit", step 4).
 *
 * Reads session JSONL files in both the Claude (`tool_use` / `tool_result`) and
 * Pi (`toolCall` / `toolResult`) formats, pairs each refused app-tool call with
 * the next call to the same tool, and tallies how many were refused again on
 * the retry or read the task record or a file before retrying. Ranks the
 * costliest refusals so the audit can file each that leaves out what passes
 * (`docs/principles.md`, "A refusal carries what passes (captain, 2026-12-04)").
 *
 * Read-only: writes nothing to user data. Plain Node 24 type stripping.
 *
 *   node scripts/refusal-counts.ts --since 2026-12-01
 *   node scripts/refusal-counts.ts --days 7 --top 10
 *   node scripts/refusal-counts.ts --dir /path/to/sessions --all --json
 */

import { type Dirent, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defaultUserDataDir } from "./dispatch-corpus/userData.ts";

const APP_TOOL_PREFIX = "mcp__infinitary__";
const RETRY_LOOKAHEAD = 40;
const DEFAULT_DAYS = 7;
const DEFAULT_TOP = 10;

const BUILTIN_TOOLS = new Set([
  "bash",
  "read",
  "write",
  "edit",
  "grep",
  "ls",
  "find",
  "Bash",
  "Read",
  "Write",
  "Edit",
  "Grep",
  "Glob",
  "WebFetch",
  "WebSearch",
  "Agent",
  "Task",
  "TodoWrite",
  "Skill",
  "ToolSearch",
  "NotebookEdit",
  "Monitor",
  "TaskStop",
  "KillShell",
  "BashOutput",
]);

const LOOKUP_TOOLS = new Set([
  "tasks",
  "Read",
  "read",
  "Grep",
  "grep",
  "Glob",
  "glob",
  "github_read",
  "ls",
  "find",
]);

/** Refusals the app did not word (client, transport or interrupted calls). */
const NON_APP_REFUSAL_PATTERNS: readonly RegExp[] = [
  /^\s*$/,
  /No such tool available/,
  /doesn't want to proceed/,
  /had no answer after two attempts/,
  /could not be parsed as JSON/,
  /stopped before the computer/,
  /Command failed:/,
  /Tool call interrupted/,
  /No result was saved for this call/,
];

export type RefusalEvent = {
  task: string;
  file: string;
  tool: string;
  timestamp: string | null;
  response: string;
  retried: boolean;
  refusedAgain: boolean;
  readBeforeRetry: boolean;
  between: string[];
};

export type RefusalGroup = {
  tool: string;
  refusal: string;
  sample: string;
  refusals: number;
  tasks: number;
  retried: number;
  refusedAgain: number;
  readBeforeRetry: number;
  estimatedExtraCalls: number;
};

export type RefusalReport = {
  since: string | null;
  until: string | null;
  filesScanned: number;
  totalRefusals: number;
  excludedNonAppRefusals: number;
  appRefusals: number;
  tasksAffected: number;
  retried: number;
  refusedAgain: number;
  readBeforeRetry: number;
  top: RefusalGroup[];
};

type ParsedCall = {
  id: string;
  rawName: string;
  tool: string;
  timestamp: string | null;
  isError: boolean;
  response: string;
};

function shortToolName(rawName: string): string {
  return rawName.startsWith(APP_TOOL_PREFIX) ? rawName.slice(APP_TOOL_PREFIX.length) : rawName;
}

export function isAppTool(rawName: string): boolean {
  if (!rawName || BUILTIN_TOOLS.has(rawName)) return false;
  if (rawName.startsWith("mcp__") && !rawName.startsWith(APP_TOOL_PREFIX)) return false;
  return true;
}

export function isExcludedRefusal(text: string): boolean {
  return NON_APP_REFUSAL_PATTERNS.some((pattern) => pattern.test(text));
}

function textOfContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const block of content) {
    if (
      block &&
      typeof block === "object" &&
      (block as { type?: unknown }).type === "text" &&
      typeof (block as { text?: unknown }).text === "string"
    ) {
      parts.push((block as { text: string }).text);
    }
  }
  return parts.join("\n");
}

function isoTimestampOf(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) {
    const ms = Date.parse(value);
    return Number.isNaN(ms) ? null : new Date(ms).toISOString();
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return new Date(value).toISOString();
  }
  return null;
}

/**
 * Extracts a task id from a session path like `.../<taskId>/sessions/<file>.jsonl`,
 * falling back to the file's parent directory name.
 */
export function taskIdFromSessionPath(filePath: string): string {
  const parent = dirname(filePath);
  if (basename(parent) === "sessions") {
    return basename(dirname(parent)) || "unknown";
  }
  return basename(parent) || "unknown";
}

/**
 * Parses one session file's JSONL lines (Claude or Pi format) and returns every
 * refused app-tool call with its retry and read-before-retry outcome.
 */
export function scanSessionText(
  text: string,
  meta: { task: string; file: string; sinceMs?: number; untilMs?: number },
): RefusalEvent[] {
  const calls: ParsedCall[] = [];
  const byId = new Map<string, ParsedCall>();

  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    if (!parsed || typeof parsed !== "object") continue;
    const entry = parsed as { timestamp?: unknown; message?: unknown };
    const message = entry.message;
    if (!message || typeof message !== "object") continue;
    const msg = message as {
      role?: unknown;
      content?: unknown;
      toolCallId?: unknown;
      isError?: unknown;
      timestamp?: unknown;
    };
    const role = msg.role;
    const ts = isoTimestampOf(entry.timestamp ?? msg.timestamp);

    if (role === "assistant" && Array.isArray(msg.content)) {
      for (const block of msg.content) {
        if (!block || typeof block !== "object") continue;
        const item = block as { type?: unknown; id?: unknown; name?: unknown };
        if (item.type !== "tool_use" && item.type !== "toolCall") continue;
        if (typeof item.name !== "string" || typeof item.id !== "string") continue;
        const call: ParsedCall = {
          id: item.id,
          rawName: item.name,
          tool: shortToolName(item.name),
          timestamp: ts,
          isError: false,
          response: "",
        };
        calls.push(call);
        byId.set(call.id, call);
      }
    } else if (role === "user" && Array.isArray(msg.content)) {
      for (const block of msg.content) {
        if (!block || typeof block !== "object") continue;
        const item = block as {
          type?: unknown;
          tool_use_id?: unknown;
          is_error?: unknown;
          content?: unknown;
        };
        if (item.type !== "tool_result" || typeof item.tool_use_id !== "string") continue;
        const call = byId.get(item.tool_use_id);
        if (!call) continue;
        call.isError = Boolean(item.is_error);
        call.response = textOfContent(item.content);
      }
    } else if (role === "toolResult" && typeof msg.toolCallId === "string") {
      const call = byId.get(msg.toolCallId);
      if (!call) continue;
      call.isError = Boolean(msg.isError);
      call.response = textOfContent(msg.content);
    }
  }

  const events: RefusalEvent[] = [];
  for (let i = 0; i < calls.length; i += 1) {
    const call = calls[i];
    if (!call || !call.isError || !isAppTool(call.rawName)) continue;

    if (call.timestamp !== null) {
      const callMs = Date.parse(call.timestamp);
      if (meta.sinceMs !== undefined && callMs < meta.sinceMs) continue;
      if (meta.untilMs !== undefined && callMs > meta.untilMs) continue;
    }

    let nextIndex = -1;
    const limit = Math.min(calls.length, i + RETRY_LOOKAHEAD);
    for (let j = i + 1; j < limit; j += 1) {
      if (calls[j]?.tool === call.tool) {
        nextIndex = j;
        break;
      }
    }

    const nextCall = nextIndex >= 0 ? calls[nextIndex] : undefined;
    const between =
      nextIndex >= 0
        ? calls.slice(i + 1, nextIndex).map((item) => item.tool)
        : [];
    const readBeforeRetry = between.some((name) => LOOKUP_TOOLS.has(name));

    events.push({
      task: meta.task,
      file: meta.file,
      tool: call.tool,
      timestamp: call.timestamp,
      response: call.response,
      retried: nextCall !== undefined,
      refusedAgain: nextCall !== undefined && nextCall.isError,
      readBeforeRetry,
      between,
    });
  }

  return events;
}

/**
 * Normalizes a refusal's text into a grouping key so calls that hit the same
 * refusal with different ids, numbers or quoted values count together.
 */
export function normalizeRefusal(text: string): string {
  const trimmed = text.trim();
  if (trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (Array.isArray(parsed) && parsed.length > 0 && typeof parsed[0] === "object") {
        const signatures = new Set<string>();
        for (const item of parsed) {
          if (!item || typeof item !== "object") continue;
          const issue = item as { code?: unknown; path?: unknown };
          const code = typeof issue.code === "string" ? issue.code : "issue";
          const path = Array.isArray(issue.path)
            ? issue.path.map((seg) => (typeof seg === "number" ? "N" : String(seg))).join(".")
            : "";
          signatures.add(`${code}:${path}`);
        }
        if (signatures.size > 0) {
          return `zod: ${[...signatures].sort().join("; ")}`;
        }
      }
    } catch {
      // Fall through to text normalization for truncated JSON.
    }
  }

  const firstLine = trimmed.split(/\r?\n/).find((line) => line.trim()) ?? trimmed;
  return firstLine
    .replace(/"[^"]{0,200}"/g, '"<val>"')
    .replace(/\bINF-\d+\b/g, "<task>")
    .replace(/\bcard-[a-z0-9-]+\b/gi, "<card>")
    .replace(/\b[0-9a-f]{7,64}\b/g, "<sha>")
    .replace(/\b\d+\b/g, "<n>")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 140);
}

/**
 * Aggregates refusal events into ranked refusal groups, excluding non-app
 * transport/client errors from the ranking while counting them separately.
 */
export function summarizeRefusals(
  events: readonly RefusalEvent[],
  options: {
    since?: string | null;
    until?: string | null;
    filesScanned?: number;
    top?: number;
  } = {},
): RefusalReport {
  const topLimit = options.top ?? DEFAULT_TOP;
  let excludedNonAppRefusals = 0;
  let appRefusals = 0;
  let retried = 0;
  let refusedAgain = 0;
  let readBeforeRetry = 0;
  const tasksAll = new Set<string>();

  type Acc = {
    tool: string;
    refusal: string;
    sample: string;
    refusals: number;
    tasks: Set<string>;
    retried: number;
    refusedAgain: number;
    readBeforeRetry: number;
  };
  const groups = new Map<string, Acc>();

  for (const event of events) {
    if (isExcludedRefusal(event.response)) {
      excludedNonAppRefusals += 1;
      continue;
    }
    appRefusals += 1;
    tasksAll.add(event.task);
    if (event.retried) retried += 1;
    if (event.refusedAgain) refusedAgain += 1;
    if (event.readBeforeRetry) readBeforeRetry += 1;

    const refusal = normalizeRefusal(event.response);
    const key = `${event.tool}\0${refusal}`;
    let acc = groups.get(key);
    if (!acc) {
      const sample = event.response.replace(/\s+/g, " ").trim().slice(0, 240);
      acc = {
        tool: event.tool,
        refusal,
        sample,
        refusals: 0,
        tasks: new Set(),
        retried: 0,
        refusedAgain: 0,
        readBeforeRetry: 0,
      };
      groups.set(key, acc);
    }
    acc.refusals += 1;
    acc.tasks.add(event.task);
    if (event.retried) acc.retried += 1;
    if (event.refusedAgain) acc.refusedAgain += 1;
    if (event.readBeforeRetry) acc.readBeforeRetry += 1;
  }

  const ranked: RefusalGroup[] = [...groups.values()]
    .map((acc) => ({
      tool: acc.tool,
      refusal: acc.refusal,
      sample: acc.sample,
      refusals: acc.refusals,
      tasks: acc.tasks.size,
      retried: acc.retried,
      refusedAgain: acc.refusedAgain,
      readBeforeRetry: acc.readBeforeRetry,
      estimatedExtraCalls: acc.refusals + acc.readBeforeRetry,
    }))
    .sort(
      (a, b) =>
        b.estimatedExtraCalls - a.estimatedExtraCalls ||
        b.refusedAgain - a.refusedAgain ||
        b.refusals - a.refusals ||
        b.tasks - a.tasks ||
        a.tool.localeCompare(b.tool) ||
        a.refusal.localeCompare(b.refusal),
    )
    .slice(0, topLimit);

  return {
    since: options.since ?? null,
    until: options.until ?? null,
    filesScanned: options.filesScanned ?? 0,
    totalRefusals: events.length,
    excludedNonAppRefusals,
    appRefusals,
    tasksAffected: tasksAll.size,
    retried,
    refusedAgain,
    readBeforeRetry,
    top: ranked,
  };
}

/**
 * Collects `.jsonl` session files from task roots (`<root>/<taskId>/sessions/*.jsonl`),
 * a `sessions/` directory, or a folder holding `.jsonl` files directly, without
 * descending into unrelated task folders (`temp/`, `evidence/`, `staged/`, `antigravity/`).
 */
export function discoverSessionFiles(roots: readonly string[], sinceMs?: number): string[] {
  const files: string[] = [];
  const collectDirectJsonl = (dir: string): void => {
    if (!existsSync(dir)) return;
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".jsonl")) continue;
      const full = join(dir, entry.name);
      if (sinceMs !== undefined) {
        try {
          if (statSync(full).mtimeMs < sinceMs) continue;
        } catch {
          continue;
        }
      }
      files.push(full);
    }
  };

  for (const root of roots) {
    if (!existsSync(root)) continue;
    let entries: Dirent[];
    try {
      entries = readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = join(root, entry.name);
      if (entry.isFile() && entry.name.endsWith(".jsonl")) {
        if (sinceMs !== undefined) {
          try {
            if (statSync(full).mtimeMs < sinceMs) continue;
          } catch {
            continue;
          }
        }
        files.push(full);
      } else if (entry.isDirectory()) {
        if (entry.name === "sessions") {
          collectDirectJsonl(full);
        } else {
          collectDirectJsonl(join(full, "sessions"));
        }
      }
    }
  }
  return files.sort();
}

export function defaultSessionRoots(userDataDir = defaultUserDataDir()): string[] {
  return [join(userDataDir, "crewmates"), join(userDataDir, "work", "tasks")];
}

export function scanSessionDirectories(
  roots: readonly string[],
  options: { sinceMs?: number; untilMs?: number; top?: number } = {},
): RefusalReport {
  const files = discoverSessionFiles(roots, options.sinceMs);
  const events: RefusalEvent[] = [];
  for (const file of files) {
    let text: string;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    const task = taskIdFromSessionPath(file);
    events.push(
      ...scanSessionText(text, {
        task,
        file,
        sinceMs: options.sinceMs,
        untilMs: options.untilMs,
      }),
    );
  }
  return summarizeRefusals(events, {
    since: options.sinceMs !== undefined ? new Date(options.sinceMs).toISOString() : null,
    until: options.untilMs !== undefined ? new Date(options.untilMs).toISOString() : null,
    filesScanned: files.length,
    top: options.top,
  });
}

function pct(part: number, whole: number): string {
  if (whole === 0) return "0%";
  return `${Math.round((100 * part) / whole)}%`;
}

export function formatReport(report: RefusalReport): string {
  const lines: string[] = [];
  const windowLabel =
    report.since && report.until
      ? `${report.since} to ${report.until}`
      : report.since
        ? `since ${report.since}`
        : report.until
          ? `until ${report.until}`
          : "all time";
  lines.push(`Refusal counts (${windowLabel})`);
  lines.push(
    `Sessions scanned: ${report.filesScanned} | App refusals: ${report.appRefusals} across ${report.tasksAffected} tasks (excluded non-app: ${report.excludedNonAppRefusals})`,
  );
  lines.push(
    `Retried: ${report.retried} (${pct(report.retried, report.appRefusals)}) | Refused again: ${report.refusedAgain} (${pct(report.refusedAgain, report.appRefusals)}) | Read before retry: ${report.readBeforeRetry} (${pct(report.readBeforeRetry, report.appRefusals)})`,
  );
  if (report.top.length === 0) {
    lines.push("No refused app-tool calls found in this window.");
    return lines.join("\n");
  }
  lines.push("");
  lines.push(`Top ${report.top.length} costliest refusals:`);
  report.top.forEach((group, index) => {
    lines.push(
      `${index + 1}. [${group.tool}] cost=${group.estimatedExtraCalls} refusals=${group.refusals} tasks=${group.tasks} refusedAgain=${group.refusedAgain} (${pct(group.refusedAgain, group.refusals)}) readBeforeRetry=${group.readBeforeRetry} (${pct(group.readBeforeRetry, group.refusals)})`,
    );
    lines.push(`   ${group.refusal}`);
  });
  return lines.join("\n");
}

function parseArgs(argv: readonly string[]): {
  dirs: string[];
  userData?: string;
  sinceMs?: number;
  untilMs?: number;
  top: number;
  json: boolean;
  help: boolean;
} {
  const dirs: string[] = [];
  let userData: string | undefined;
  let sinceArg: string | undefined;
  let untilArg: string | undefined;
  let days = DEFAULT_DAYS;
  let all = false;
  let top = DEFAULT_TOP;
  let json = false;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--json") {
      json = true;
    } else if (arg === "--all") {
      all = true;
    } else if (arg === "--dir" && argv[i + 1]) {
      dirs.push(resolve(argv[++i] ?? ""));
    } else if (arg === "--user-data" && argv[i + 1]) {
      userData = resolve(argv[++i] ?? "");
    } else if (arg === "--since" && argv[i + 1]) {
      sinceArg = argv[++i];
    } else if (arg === "--until" && argv[i + 1]) {
      untilArg = argv[++i];
    } else if (arg === "--days" && argv[i + 1]) {
      const parsed = Number(argv[++i]);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        throw new Error(`--days must be a positive number; got "${argv[i]}"`);
      }
      days = parsed;
    } else if (arg === "--top" && argv[i + 1]) {
      const parsed = Number(argv[++i]);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        throw new Error(`--top must be a positive integer; got "${argv[i]}"`);
      }
      top = parsed;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  let sinceMs: number | undefined;
  if (!all) {
    if (sinceArg !== undefined) {
      sinceMs = Date.parse(sinceArg);
      if (Number.isNaN(sinceMs)) {
        throw new Error(`--since must be a valid ISO date or timestamp; got "${sinceArg}"`);
      }
    } else {
      sinceMs = Date.now() - days * 24 * 60 * 60 * 1000;
    }
  }

  let untilMs: number | undefined;
  if (untilArg !== undefined) {
    untilMs = Date.parse(untilArg);
    if (Number.isNaN(untilMs)) {
      throw new Error(`--until must be a valid ISO date or timestamp; got "${untilArg}"`);
    }
  }

  return { dirs, userData, sinceMs, untilMs, top, json, help };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.help) {
    console.log(
      [
        "Usage: node scripts/refusal-counts.ts [options]",
        "  --since <ISO>       Count refusals on or after this timestamp (default: 7 days ago)",
        "  --until <ISO>       Count refusals on or before this timestamp",
        "  --days <n>          Look back this many days when --since is omitted (default: 7)",
        "  --all               Scan all timestamps with no cutoff",
        "  --top <n>           Number of costliest refusals to list (default: 10)",
        "  --dir <path>        Session root directory to scan (repeatable)",
        "  --user-data <path>  Infinitary userData directory (scans crewmates/ and work/tasks/)",
        "  --json              Print the report as JSON",
      ].join("\n"),
    );
  } else {
    const roots = parsed.dirs.length > 0 ? parsed.dirs : defaultSessionRoots(parsed.userData);
    const report = scanSessionDirectories(roots, {
      sinceMs: parsed.sinceMs,
      untilMs: parsed.untilMs,
      top: parsed.top,
    });
    console.log(parsed.json ? JSON.stringify(report, null, 2) : formatReport(report));
  }
}
