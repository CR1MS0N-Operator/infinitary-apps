import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  renameSync,
  type Stats,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import { setImmediate as nextTurn } from "node:timers/promises";
import { locateClaudeTranscript } from "../claude/claudeTranscript";
import {
  CALL_HINTS,
  FENCE_HINT,
  type LegacyCalls,
  type Scrubbed,
  type ScrubRule,
  scrubJsonLineSteps,
  scrubJsonLines,
  scrubText,
  scrubValue,
} from "../storage/outsideDataScrub";

/**
 * The files a saved conversation is kept in, and replacing what is due in
 * them (INF-952, INF-1094; docs/task-retention.md, "Words from outside"):
 * the pass on the home (`SavedOutsideData`) and a computer that runs work,
 * for the conversations it holds (`SessionHost`), read and write them the
 * same way.
 */

/** The text files a saved conversation is kept in; anything else (a picture) has no words to find. */
const TEXT_FILES = new Set([".jsonl", ".json", ".txt", ".md", ".log"]);

/** The Claude client's session id, as the app's copies are named (`SessionRecordStore`). */
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9-]*$/;

/**
 * One kind's words due in a pass, as plain data a computer that runs work
 * can be sent: everything its label fenced and read by `until` goes, and
 * `note` stands where it was.
 */
export type DueKind = { label: string; until: number; note: string };

/** The rule a pass replaces by: a span is due once its kind's `until` is past its read time. */
export function dueRule(kinds: readonly DueKind[]): ScrubRule {
  const byLabel = new Map(kinds.map((kind) => [kind.label, kind]));
  return {
    due: (label, at) => {
      const until = byLabel.get(label)?.until;
      return until !== undefined && at <= until;
    },
    note: (label) => byLabel.get(label)?.note ?? label,
    labels: [...byLabel.keys()],
  };
}

/**
 * A crewmate's saved conversation: its record folder, the record its
 * session names when that lies outside it, and the Claude client's own
 * files for each Claude session the folder holds a copy of, where that
 * computer keeps a Claude client's files.
 */
export function conversationFiles(
  conversation: { dir: string; token?: string; cwd: string },
  claude: ClaudeFiles | undefined,
): string[] {
  const { dir, token, cwd } = conversation;
  const files = textFilesUnder(dir);
  if (token?.endsWith(".jsonl") && !files.includes(token) && isFile(token)) files.push(token);
  if (!claude) return files;
  const ids = new Set(sessionIdsIn(dir));
  if (token && SESSION_ID.test(token)) ids.add(token);
  for (const id of ids) files.push(...claude.filesOf(id, cwd));
  return files;
}

/**
 * Where the Claude client keeps a session: its transcript, and the folder
 * beside it with the outputs too long for the transcript and its helpers'
 * own transcripts. Each Claude account may keep its sessions in a folder of
 * its own, and a conversation moved between accounts leaves a copy in each,
 * so every folder is searched and every copy found. A full pass lists the
 * client's folders once rather than searching them for each session.
 */
export class ClaudeFiles {
  private index: Map<string, string[]> | undefined;

  constructor(
    private readonly configDirs: readonly string[],
    private readonly listAll: boolean,
  ) {}

  filesOf(sessionId: string, cwd: string): string[] {
    return this.locate(sessionId, cwd).flatMap((transcript) => [
      transcript,
      ...textFilesUnder(join(dirname(transcript), sessionId)),
    ]);
  }

  private locate(sessionId: string, cwd: string): string[] {
    if (!this.listAll)
      return this.configDirs.flatMap(
        (configDir) => locateClaudeTranscript({ configDir, cwd, sessionId }) ?? [],
      );
    this.index ??= this.list();
    return this.index.get(sessionId) ?? [];
  }

  private list(): Map<string, string[]> {
    const index = new Map<string, string[]>();
    for (const configDir of this.configDirs) {
      const projects = join(configDir, "projects");
      for (const dir of entriesOf(projects)) {
        for (const name of entriesOf(join(projects, dir))) {
          if (!name.endsWith(".jsonl")) continue;
          const id = name.slice(0, -".jsonl".length);
          index.set(id, [...(index.get(id) ?? []), join(projects, dir, name)]);
        }
      }
    }
    return index;
  }
}

function entriesOf(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

function isFile(path: string): boolean {
  try {
    return lstatSync(path).isFile();
  } catch {
    return false;
  }
}

/** Every text file under a folder, never following a link. */
export function textFilesUnder(dir: string): string[] {
  const files: string[] = [];
  const walk = (at: string) => {
    for (const name of entriesOf(at)) {
      const path = join(at, name);
      let kind: ReturnType<typeof lstatSync>;
      try {
        kind = lstatSync(path);
      } catch {
        continue;
      }
      if (kind.isDirectory()) walk(path);
      else if (kind.isFile() && TEXT_FILES.has(extname(name))) files.push(path);
    }
  };
  if (existsSync(dir)) walk(dir);
  return files;
}

/** The Claude session ids the app holds copies of in a record folder. */
export function sessionIdsIn(dir: string): string[] {
  return entriesOf(dir)
    .filter((name) => name.endsWith(".jsonl") && !name.endsWith(".served.jsonl"))
    .map((name) => basename(name, ".jsonl"))
    .filter((id) => SESSION_ID.test(id) && !id.includes("_"));
}

function scrubFile(
  file: string,
  bytes: Buffer,
  rule: ScrubRule,
  legacy: readonly LegacyCalls[],
  at: number,
): Scrubbed<Buffer | string> {
  const kind = extname(file);
  if (kind === ".jsonl") return scrubJsonLines(bytes, rule, { at, legacy });
  const content = bytes.toString("utf8");
  if (kind === ".json") {
    try {
      const done = scrubValue(JSON.parse(content), rule, at);
      return done.replaced
        ? { value: JSON.stringify(done.value), replaced: done.replaced }
        : { value: content, replaced: 0 };
    } catch {
      // Not JSON after all: its text, as written.
    }
  }
  return scrubText(content, rule, at);
}

/**
 * A saved JSONL record with its due words replaced, a step at a time with
 * the main thread's other work let in between steps: a pass reads every
 * conversation, and the first mate's run to tens of megabytes.
 */
async function scrubLetting(
  bytes: Buffer,
  rule: ScrubRule,
  legacy: readonly LegacyCalls[],
  at: number,
): Promise<Scrubbed<Buffer>> {
  const steps = scrubJsonLineSteps(bytes, rule, { at, legacy });
  for (;;) {
    const next = steps.next();
    if (next.done) return next.value;
    await nextTurn();
  }
}

/**
 * How much of what a pass would write it keeps for the rewrite, over the
 * files of one conversation it found something due in before letting it
 * go: two of a first mate's largest conversations. A delete can find every
 * file due at once, and the app's memory holds only so many.
 */
const KEPT_WRITES_MAX_BYTES = 128 * 1024 * 1024;

/** What a pass may still keep of what it would write, for one conversation's files. */
export type KeptWrites = { bytes: number };

export function keptWrites(): KeptWrites {
  return { bytes: KEPT_WRITES_MAX_BYTES };
}

/**
 * A file a pass found something due in: what it would be written as, when
 * the pass could keep it, and its size and change time when read, which
 * `rewriteDue` finds it still at.
 */
export type DueFile = {
  file: string;
  written?: Buffer | string;
  replaced: number;
  size: number;
  mtimeMs: number;
};

/**
 * What is due in a file, read without changing it; undefined when nothing
 * is. What it would write is kept while `kept` has room for it.
 */
export async function dueIn(
  file: string,
  rule: ScrubRule,
  legacy: readonly LegacyCalls[],
  since: number | undefined,
  kept?: KeptWrites,
): Promise<DueFile | undefined> {
  let facts: Awaited<ReturnType<typeof stat>>;
  try {
    facts = await stat(file);
  } catch {
    return undefined;
  }
  if (since !== undefined && facts.mtimeMs < since) return undefined;
  let bytes: Buffer;
  try {
    bytes = await readFile(file);
  } catch {
    return undefined;
  }
  let done: Scrubbed<Buffer | string>;
  if (extname(file) === ".jsonl") done = await scrubLetting(bytes, rule, legacy, facts.mtimeMs);
  else {
    const hinted =
      bytes.includes(FENCE_HINT) ||
      (legacy.length > 0 && CALL_HINTS.some((hint) => bytes.includes(hint)));
    if (!hinted) return undefined;
    done = scrubFile(file, bytes, rule, legacy, facts.mtimeMs);
  }
  if (done.replaced === 0) return undefined;
  const due: DueFile = { file, replaced: done.replaced, size: facts.size, mtimeMs: facts.mtimeMs };
  const size = typeof done.value === "string" ? Buffer.byteLength(done.value) : done.value.length;
  if (kept && size <= kept.bytes) {
    kept.bytes -= size;
    due.written = done.value;
  }
  return due;
}

/**
 * Write a file again with what is due replaced: read, replaced and renamed
 * into place in one go, keeping its mode and its times. Answers how many it
 * replaced.
 */
export function rewrite(file: string, rule: ScrubRule, legacy: readonly LegacyCalls[]): number {
  let facts: ReturnType<typeof statSync>;
  let bytes: Buffer;
  try {
    facts = statSync(file);
    bytes = readFileSync(file);
  } catch {
    return 0;
  }
  const done = scrubFile(file, bytes, rule, legacy, facts.mtimeMs);
  if (done.replaced === 0) return 0;
  replaceWith(file, done.value, facts);
  return done.replaced;
}

/**
 * Write a file `dueIn` found something due in, as that read made it while
 * the file is still the size and change time it was read at; one written
 * since, such as by a turn between the read and now, or one whose result
 * was not kept, is read and replaced again in one go. Answers how many it
 * replaced.
 */
export function rewriteDue(due: DueFile, rule: ScrubRule, legacy: readonly LegacyCalls[]): number {
  let facts: ReturnType<typeof statSync>;
  try {
    facts = statSync(due.file);
  } catch {
    return 0;
  }
  if (!due.written || facts.size !== due.size || facts.mtimeMs !== due.mtimeMs)
    return rewrite(due.file, rule, legacy);
  replaceWith(due.file, due.written, facts);
  return due.replaced;
}

/**
 * Put what was written in a file's place, keeping its mode and its times.
 * The times stay because readers pick the live copy of a Claude
 * conversation, left in several login folders, by the one written last
 * (`carryTranscript`, `newestClientTranscript`): a scrub that dated a frozen
 * copy now would make it win over the conversation's live copy.
 */
function replaceWith(file: string, written: Buffer | string, facts: Stats): void {
  const temp = `${file}.${process.pid}.outside`;
  writeFileSync(temp, written, { mode: facts.mode & 0o777 });
  renameSync(temp, file);
  utimesSync(file, facts.atime, facts.mtime);
}
