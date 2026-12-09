/**
 * Closed typed hints extracted from a shell tool call's arguments at the
 * session boundary, so the host supervisor's spin circuit breakers can detect
 * `git commit` forward mutations and repeated polling shell prefixes (`sleep`,
 * `tail`, `ps`) without ever broadcasting or retaining raw command strings.
 */

export const POLLING_SHELL_PREFIXES = ["sleep", "tail", "ps"] as const;
export type PollingShellPrefix = (typeof POLLING_SHELL_PREFIXES)[number];

export type ShellCommandHint = {
  gitCommit?: true;
  shellPrefix?: PollingShellPrefix;
};

const POLLING_PREFIX_SET: ReadonlySet<string> = new Set(POLLING_SHELL_PREFIXES);

const SHELL_TOOL_NAMES: ReadonlySet<string> = new Set(["bash", "run_command", "shell", "terminal"]);

/** Strip MCP/namespace prefixes (e.g. `default_api:`, `mcp__server__`) and lowercase. */
export function normalizeToolName(toolName: string): string {
  const trimmed = toolName.trim();
  const colonIdx = trimmed.lastIndexOf(":");
  const withoutColon = colonIdx >= 0 ? trimmed.slice(colonIdx + 1) : trimmed;
  const mcpDouble = withoutColon.match(/^mcp__[^_]+__(.+)$/i);
  const base = mcpDouble?.[1] ?? withoutColon;
  return base.toLowerCase();
}

export function isShellToolName(toolName: string): boolean {
  return SHELL_TOOL_NAMES.has(normalizeToolName(toolName));
}

/** Pull the command string from Pi (`command`), Claude (`command`), or Antigravity (`CommandLine`). */
export function extractShellCommand(args: unknown): string | undefined {
  if (!args || typeof args !== "object") return undefined;
  const record = args as Record<string, unknown>;
  if (typeof record.command === "string") return record.command;
  if (typeof record.CommandLine === "string") return record.CommandLine;
  return undefined;
}

/**
 * Split a shell command line into top-level command segments separated by
 * unquoted `;`, `&&`, `||`, `|`, or newlines.
 */
function splitSegments(command: string): string[] {
  const segments: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  let escaped = false;
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i] ?? "";
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\" && quote !== "'") {
      current += ch;
      escaped = true;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = null;
      current += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === ";" || ch === "\n" || ch === "|") {
      segments.push(current);
      current = "";
      if (ch === "|" && command[i + 1] === "|") i += 1;
      continue;
    }
    if (ch === "&" && command[i + 1] === "&") {
      segments.push(current);
      current = "";
      i += 1;
      continue;
    }
    current += ch;
  }
  if (current.trim().length > 0) segments.push(current);
  return segments;
}

const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

/** Tokenize a single shell segment into unquoted words (enough for command & subcommand detection). */
function segmentTokens(segment: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  let escaped = false;
  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i] ?? "";
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\" && quote !== "'") {
      escaped = true;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
      continue;
    }
    current += ch;
  }
  if (current.length > 0) tokens.push(current);
  return tokens;
}

function commandBasename(token: string): string {
  const slash = token.lastIndexOf("/");
  return (slash >= 0 ? token.slice(slash + 1) : token).toLowerCase();
}

/** Git global flags that take a separate argument token before the subcommand. */
const GIT_FLAGS_WITH_VALUE: ReadonlySet<string> = new Set([
  "-C",
  "-c",
  "--git-dir",
  "--work-tree",
  "--namespace",
  "--config-env",
]);

function segmentIsGitCommit(tokens: readonly string[]): boolean {
  let i = 0;
  while (i < tokens.length && ENV_ASSIGNMENT.test(tokens[i] ?? "")) i += 1;
  const cmd = tokens[i];
  if (!cmd || commandBasename(cmd) !== "git") return false;
  i += 1;
  while (i < tokens.length) {
    const tok = tokens[i] ?? "";
    if (tok === "--") return false;
    if (tok.startsWith("-")) {
      if (GIT_FLAGS_WITH_VALUE.has(tok)) i += 2;
      else i += 1;
      continue;
    }
    return tok === "commit";
  }
  return false;
}

function segmentPollingPrefix(tokens: readonly string[]): PollingShellPrefix | undefined {
  let i = 0;
  while (i < tokens.length && ENV_ASSIGNMENT.test(tokens[i] ?? "")) i += 1;
  const cmd = tokens[i];
  if (!cmd) return undefined;
  const base = commandBasename(cmd);
  return POLLING_PREFIX_SET.has(base) ? (base as PollingShellPrefix) : undefined;
}

/**
 * Classify a shell command string into a closed hint for spin detection.
 * Returns `undefined` when the command is neither a `git commit` nor a
 * polling prefix (`sleep`, `tail`, `ps`).
 */
export function classifyShellCommand(command: string): ShellCommandHint | undefined {
  const trimmed = command.trim();
  if (!trimmed) return undefined;
  const segments = splitSegments(trimmed);
  let gitCommit = false;
  let shellPrefix: PollingShellPrefix | undefined;
  for (let idx = 0; idx < segments.length; idx += 1) {
    const tokens = segmentTokens(segments[idx] ?? "");
    if (tokens.length === 0) continue;
    if (idx === 0) shellPrefix = segmentPollingPrefix(tokens);
    if (segmentIsGitCommit(tokens)) gitCommit = true;
  }
  if (!gitCommit && !shellPrefix) return undefined;
  return {
    ...(gitCommit ? { gitCommit: true as const } : {}),
    ...(shellPrefix ? { shellPrefix } : {}),
  };
}
