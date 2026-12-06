/**
 * The second-copies ledger (INF-8661's plan, part 1; docs/helper.md, "A new
 * feature"). A rule about what every computer keeps is written once, for every
 * computer (docs/principles.md), so this check holds what the code still has
 * twice and lets it only shrink:
 *
 *   branches  per file outside the adapter folders, the lines that branch on
 *             where a task or account lives, split into slices: a slice a plan
 *             part merges never grows against the branch's base, and every
 *             new branch needs a slice that stands with a listed reason;
 *   pairs     the second copies the plan's survey named, each merged by its
 *             part or standing with a reason; an entry leaves only once a
 *             side's file or declaration is gone;
 *   nameOnly  exported names that look like a place-named copy of another
 *             export and are not one.
 *
 * The data is `scripts/second-copies-ledger.ts`; this file only keeps it and
 * the code in step. Whether a difference rests on a listed reason is a
 * judgment its author and reviewer make. Plain Node type stripping, no
 * install; `pnpm check` runs it.
 *
 *   node scripts/second-copies.ts                  exits 1 naming each problem
 *   node scripts/second-copies.ts --base <commit>  compares with that commit's ledger
 *   node scripts/second-copies.ts --list           every counted branch line
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { baseRef } from "./check-changed.ts";

/** The seven reasons a difference between the home and another computer may stand (docs/principles.md). */
export const REASONS = ["owns", "one record", "link", "older", "nobody there", "platform", "captain"] as const;
export type Reason = (typeof REASONS)[number];

/** The parts of INF-8661's plan that merge what is written twice, by the ids its card gave them. */
export const PARTS = [
  "computer-port",
  "account-choice",
  "account-cards",
  "sign-in-views",
  "sign-in-channels",
  "working-copies",
  "tool-table",
  "restart-rules",
  "shared-build",
  "start-and-update",
] as const;
export type Part = (typeof PARTS)[number];

export type Owner = { merges: Part } | { stands: Reason; why: string };
export type Slice = Owner & { count: number };
/** A side of a pair: a file, and the declaration there that carries the copy, or its exact text where none does. */
export type Side = { path: string; name: string };
export type Pair = Owner & { sides: Side[] };
export type Ledger = {
  branches: Record<string, Slice[]>;
  pairs: Record<string, Pair>;
  /** `<path> <name>` of an export that only shares a word with another, and why it is no copy. */
  nameOnly: Record<string, string>;
};

/** Where a place is an adapter's own business: a branch here is how a side is told apart. */
export const ADAPTER_FOLDERS = ["src/core/placed/", "src/core/helper/", "src/core/devices/", "src/core/computers/"];

const POINTER = '(docs/helper.md, "A new feature")';

/** Non-test TypeScript under src, the code the ledger reads. */
export function readsFile(path: string): boolean {
  return /^src\/.*\.tsx?$/.test(path) && !/\.(test|spec)\.tsx?$/.test(path) && !/\.d\.ts$/.test(path);
}

export function outsideAdapters(path: string): boolean {
  return !ADAPTER_FOLDERS.some((folder) => path.startsWith(folder));
}

/** Comments become spaces so a line keeps its number; a `//` inside a string such as a URL stays. */
function withoutComments(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, " "))
    .replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
}

const PLACE = "deviceId|machineId|outOfReach|machine";
const CHAIN = String.raw`(?:[\w$]+(?:\?\.|!?\.))*`;
const NOTHING = String.raw`(?:LOCAL_MACHINE_ID|null|undefined)`;
const EQ = "(?:===|!==|==|!=)";
// A place compared with the home or with nothing, either way round.
const COMPARED = new RegExp(
  String.raw`(?<![\w$.])${CHAIN}\b(${PLACE})\s*${EQ}\s*${NOTHING}\b|\b${NOTHING}\s*${EQ}\s*${CHAIN}\b(${PLACE})\b(?![\w$])`,
  "g",
);
// A place tested for being set: after `!`, `&&`, `||` or `if (`, or before `&&`, `||` or a ternary's `?`.
// A comparison with another id is a lookup, not a place: neither what follows nor what comes before may compare it.
const TESTED = new RegExp(
  String.raw`(?:!|&&|\|\||\bif\s*\()\s*${CHAIN}\b(${PLACE})\b(?![\w$])(?!\s*(?:${EQ}|\?\?|\?\.|[.:(\[]|=(?!=)))|(?<![\w$.])(?<!${EQ}\s*)${CHAIN}\b(${PLACE})\s*(?:&&|\|\||\?(?![.?:]))`,
  "g",
);

// Any comparison with the home's id, whatever it compares: `machineOf(task.id) === LOCAL_MACHINE_ID`.
const HOME = new RegExp(String.raw`${EQ}\s*(?:LOCAL_MACHINE_ID|RUNS_ON_THIS_MAC)\b|\b(?:LOCAL_MACHINE_ID|RUNS_ON_THIS_MAC)\s*${EQ}`);
// A place made a boolean, or a list kept or searched by whether its place is set.
const KEPT = new RegExp(
  String.raw`\bBoolean\(\s*${CHAIN}\b(${PLACE})\s*\)|\.(?:filter|some|every|find|findIndex|findLast)\(\s*(?:\(\s*[\w$]+\s*\)|[\w$]+)\s*=>\s*!?\s*${CHAIN}\b(${PLACE})\s*\)`,
  "g",
);

/**
 * The lines of a file that branch on where a task or account lives, 1-based.
 * `machine` is a common word (a state machine), so it counts only in a file
 * that names `LOCAL_MACHINE_ID`, where it is a computer's id.
 */
export function placeBranchesIn(text: string): number[] {
  const machines = text.includes("LOCAL_MACHINE_ID");
  const counts = (match: RegExpMatchArray): boolean => {
    const name = match[1] ?? match[2];
    return name !== "machine" || machines;
  };
  const lines: number[] = [];
  withoutComments(text)
    .split("\n")
    .forEach((line, index) => {
      if (HOME.test(line) || [...line.matchAll(COMPARED), ...line.matchAll(TESTED), ...line.matchAll(KEPT)].some(counts))
        lines.push(index + 1);
    });
  return lines;
}

/** The names a file exports at the start of a line. */
export function exportsIn(text: string): string[] {
  return [
    ...text.matchAll(
      /^export\s+(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(?:const|let|function\*?|class|type|interface|enum)\s+([A-Za-z_$][\w$]*)/gm,
    ),
  ].map((match) => match[1] as string);
}

const PREFIXES = ["device", "placed", "remote"];
const SUFFIXES = ["There", "Here", "Elsewhere", "Anywhere", "Remote"];

/** The names `name` would copy for another place: `deviceForgeRowView` copies `forgeRowView`, `ClaudeAccountCardsThere` copies `ClaudeAccountCards`. */
export function placeBases(name: string): string[] {
  const bases: string[] = [];
  for (const prefix of PREFIXES)
    for (const spelled of [prefix, prefix[0]?.toUpperCase() + prefix.slice(1)]) {
      const rest = name.slice(spelled.length);
      if (!name.startsWith(spelled) || !/^[A-Z]/.test(rest)) continue;
      bases.push(spelled === prefix ? rest[0]?.toLowerCase() + rest.slice(1) : rest);
    }
  for (const suffix of SUFFIXES)
    if (name.endsWith(suffix) && name.length > suffix.length) bases.push(name.slice(0, -suffix.length));
  return bases;
}

export type Tree = {
  /** Per file outside the adapter folders, the lines that branch on a place. */
  branches: Record<string, number[]>;
  /** Per exported name, the files that export it. */
  exports: Record<string, string[]>;
  /** A file's text, or undefined when it is gone. */
  read(path: string): string | undefined;
};

/** The tree of these files, `read` giving each one's text, or undefined when it is gone. */
export function treeOf(paths: readonly string[], read: (path: string) => string | undefined): Tree {
  const branches: Record<string, number[]> = {};
  const exports: Record<string, string[]> = {};
  for (const path of paths.filter(readsFile)) {
    const text = read(path);
    if (text === undefined) continue;
    if (outsideAdapters(path)) {
      const lines = placeBranchesIn(text);
      if (lines.length) branches[path] = lines;
    }
    for (const name of exportsIn(text)) (exports[name] ??= []).push(path);
  }
  return { branches, exports, read };
}

/** The tree at `root`, in its tracked files and in new ones git does not ignore. */
export function readTree(root: string): Tree {
  const paths = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "src"], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  }).split("\0");
  return treeOf(paths, (path) => {
    try {
      return readFileSync(resolve(root, path), "utf8");
    } catch {
      // A tracked file deleted in the working copy.
      return undefined;
    }
  });
}

const ownerProblem = (where: string, owner: Owner): string | undefined => {
  if ("merges" in owner)
    return PARTS.includes(owner.merges) ? undefined : `${where} merges with "${owner.merges}", which is not a part: ${PARTS.join(", ")}`;
  if (!REASONS.includes(owner.stands)) return `${where} stands for "${owner.stands}", which is not a listed reason: ${REASONS.join(", ")}`;
  if (!owner.why?.trim()) return `${where} stands for ${owner.stands} without saying why`;
  return undefined;
};

/** What `part` merges across the whole ledger, so a split carrying a part's branches to a new file keeps its total. */
const merged = (ledger: Ledger, part: Part): number =>
  Object.values(ledger.branches)
    .flat()
    .reduce((sum, slice) => sum + ("merges" in slice && slice.merges === part ? slice.count : 0), 0);

/** Where the parenthesis opened just before `from` closes, one past it; undefined when it never does. */
function closingParen(code: string, from: number): number | undefined {
  let depth = 1;
  for (let at = from; at < code.length; at++) {
    if (code[at] === "(") depth++;
    else if (code[at] === ")" && --depth === 0) return at + 1;
  }
  return undefined;
}

/**
 * Whether `text` declares `name`: a function, class, variable, type or enum,
 * or a class or object member with a body, a value or a modifier. A side's
 * copy is its declaration, so the side is gone once the one shared version is
 * only imported or called there. Where no declaration of its own carries a
 * copy, such as a guard inside a larger function or a sentence thrown from
 * three places, the side names the exact text, which goes when the copy does.
 */
export function declares(text: string, name: string): boolean {
  if (!/^[A-Za-z_$][\w$]*$/.test(name)) return text.includes(name);
  const id = name.replace(/\$/g, "\\$");
  const code = withoutComments(text);
  const MODIFIER = "(?:export|default|declare|public|private|protected|static|readonly|async|abstract|override|get|set)";
  // A method: what follows its closing parenthesis, on any line, is a return type or its body.
  // A call at a line's start, wrapped or not, is followed by `;`, `,`, `)` or more of an expression.
  const method = new RegExp(String.raw`^[ \t]*(?:${MODIFIER}\s+)*\*?${id}\??\s*(?:<[^>\n]*>\s*)?\(`, "gm");
  for (const match of code.matchAll(method)) {
    const after = closingParen(code, (match.index ?? 0) + match[0].length);
    if (after !== undefined && /^\s*[:{]/.test(code.slice(after))) return true;
  }
  return [
    String.raw`\b(?:function\*?|class|const|let|var|type|interface|enum)\s+${id}(?![\w$])`,
    String.raw`^[ \t]*(?:${MODIFIER}\s+)+${id}[?!]?\s*[:=]`,
    String.raw`^[ \t]*${id}\s*=(?!=)`,
    // An object member whose value is a function: `noteCutOff: (accountId, cutOff) => {`.
    String.raw`^[ \t]*${id}\??\s*:\s*(?:async\s+)?(?:function\b|\([^)\n]*\)\s*(?::[^=\n]*)?=>|[\w$]+\s*=>)`,
  ].some((pattern) => new RegExp(pattern, "m").test(code));
}

function sideProblem(tree: Tree, id: string, side: Side): string | undefined {
  const text = tree.read(side.path);
  if (text === undefined) return `pair ${id}: ${side.path} is gone; delete the entry, or name the file that now holds this side`;
  if (!declares(text, side.name))
    return `pair ${id}: ${side.path} no longer declares ${side.name}; delete the entry, or name what now holds this side`;
  return undefined;
}

/**
 * Every way the tree and the ledger are out of step. With `base`, the ledger
 * the branch grew from, a part's slices may not grow and a new entry must
 * stand with a listed reason.
 */
export function ledgerProblems(tree: Tree, ledger: Ledger, base: Ledger | null): string[] {
  const problems: string[] = [];
  for (const [path, lines] of Object.entries(tree.branches)) {
    const slices = ledger.branches[path];
    const held = (slices ?? []).reduce((sum, slice) => sum + slice.count, 0);
    if (!slices)
      problems.push(
        `${path}:${lines[0]}: ${lines.length} branch${lines.length === 1 ? "" : "es"} on where a task or account lives, in a file the ledger does not hold; read the facts through the computer port, or add a slice that stands with a listed reason to scripts/second-copies-ledger.ts ${POINTER}`,
      );
    else if (lines.length > held)
      problems.push(
        `${path}:${lines.join(",")}: ${lines.length} branches on where a task or account lives, ${held} in the ledger; write the new rule once for every computer, or add a slice that stands with a listed reason ${POINTER}`,
      );
    else if (lines.length < held)
      problems.push(`${path}: ${lines.length} branch${lines.length === 1 ? "" : "es"} on where a task or account lives, ${held} in the ledger; lower its slices to match, as the ledger only falls`);
  }
  for (const [path, slices] of Object.entries(ledger.branches)) {
    if (!tree.branches[path])
      problems.push(`scripts/second-copies-ledger.ts: ${path} branches on no place now; delete its entry`);
    slices.forEach((slice, index) => {
      const where = `scripts/second-copies-ledger.ts: ${path} slice ${index + 1}`;
      const wrong = ownerProblem(where, slice);
      if (wrong) problems.push(wrong);
      if (!Number.isInteger(slice.count) || slice.count < 1) problems.push(`${where} counts ${slice.count}; a slice counts one branch or more`);
    });
  }
  if (base)
    for (const part of PARTS)
      if (merged(ledger, part) > merged(base, part))
        problems.push(
          `scripts/second-copies-ledger.ts: slices ${part} merges hold ${merged(ledger, part)} branches, ${merged(base, part)} on the base; they only fall, so a new branch stands with a listed reason ${POINTER}`,
        );

  const sides = new Set<string>();
  for (const [id, pair] of Object.entries(ledger.pairs)) {
    const wrong = ownerProblem(`scripts/second-copies-ledger.ts: pair ${id}`, pair);
    if (wrong) problems.push(wrong);
    if (pair.sides.length < 2) problems.push(`scripts/second-copies-ledger.ts: pair ${id} names ${pair.sides.length} side; a pair has two or more`);
    for (const side of pair.sides) {
      const gone = sideProblem(tree, id, side);
      if (gone) problems.push(gone);
      sides.add(`${side.path} ${side.name}`);
    }
    if (base && !base.pairs[id] && "merges" in pair)
      problems.push(`scripts/second-copies-ledger.ts: pair ${id} is new and merges with ${pair.merges}; a new pair stands with a listed reason ${POINTER}`);
  }
  if (base)
    for (const [id, pair] of Object.entries(base.pairs))
      if (!ledger.pairs[id] && pair.sides.every((side) => sideProblem(tree, id, side) === undefined))
        problems.push(
          `scripts/second-copies-ledger.ts: pair ${id} left the ledger while ${pair.sides.map((side) => side.name).join(" and ")} remain; merge them into one, or keep the entry ${POINTER}`,
        );

  const copies = new Set<string>();
  for (const [name, paths] of Object.entries(tree.exports))
    for (const original of placeBases(name))
      if (original !== name && tree.exports[original])
        for (const path of paths) {
          const key = `${path} ${name}`;
          copies.add(key);
          if (sides.has(key) || ledger.nameOnly[key] !== undefined) continue;
          problems.push(
            `${path}: ${name} is a place-named copy of ${original} (${tree.exports[original]?.join(", ")}); take the computer as a parameter instead, or add a pair that stands with a listed reason, or a nameOnly entry when it only shares a word ${POINTER}`,
          );
        }
  for (const [key, why] of Object.entries(ledger.nameOnly)) {
    if (!copies.has(key)) problems.push(`scripts/second-copies-ledger.ts: nameOnly ${key} matches no place-named export now; delete it`);
    if (!why.trim()) problems.push(`scripts/second-copies-ledger.ts: nameOnly ${key} says nothing; say what the two names each are`);
  }
  return problems;
}

/** The ledger as `commit` had it, or null where that commit has none. */
export async function ledgerAt(root: string, commit: string): Promise<Ledger | null> {
  let text: string;
  try {
    text = execFileSync("git", ["show", `${commit}:scripts/second-copies-ledger.ts`], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 16 * 1024 * 1024,
    });
  } catch {
    return null;
  }
  // The ledger is data with type-only imports, so the base's copy loads on its own.
  const folder = mkdtempSync(join(tmpdir(), "second-copies-base-"));
  try {
    const file = join(folder, "second-copies-ledger.ts");
    writeFileSync(file, text);
    return ((await import(pathToFileURL(file).href)) as { LEDGER: Ledger }).LEDGER;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

async function main(argv: string[]): Promise<number> {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const tree = readTree(root);
  if (argv.includes("--list")) {
    for (const [path, lines] of Object.entries(tree.branches))
      for (const line of lines) console.log(`${path}:${line}: ${tree.read(path)?.split("\n")[line - 1]?.trim()}`);
    return 0;
  }
  const { LEDGER } = (await import("./second-copies-ledger.ts")) as { LEDGER: Ledger };
  const at = argv.indexOf("--base");
  const commit = at >= 0 ? argv[at + 1] : baseRef(root);
  if (!commit) throw new Error("--base needs a commit");
  const problems = ledgerProblems(tree, LEDGER, await ledgerAt(root, commit));
  for (const problem of problems) console.error(problem);
  if (problems.length) {
    console.error(`second-copies: ${problems.length} out of step with the ledger`);
    return 1;
  }
  const count = (merges: boolean) =>
    Object.values(LEDGER.branches)
      .flat()
      .reduce((sum, slice) => sum + ("merges" in slice === merges ? slice.count : 0), 0);
  const pairs = Object.values(LEDGER.pairs);
  console.log(
    `second-copies: ${count(true)} place branches and ${pairs.filter((pair) => "merges" in pair).length} pairs a part merges; ${count(false)} branches and ${pairs.filter((pair) => "stands" in pair).length} pairs stand for a listed reason`,
  );
  return 0;
}

// An exit code, not process.exit, so a piped list is written whole.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = await main(process.argv.slice(2));
