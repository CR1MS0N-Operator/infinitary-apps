/**
 * Lists git tags matching a pattern that hold every given commit, in ascending
 * version order, with the earliest holding tag named first (INF-9438 part 2,
 * docs/outside-intake.md). Replaces repeated GitHub /compare reads with local
 * git ancestry after `git fetch --tags`.
 */

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

export const DEFAULT_TAG_PATTERN = "^v\\d+\\.\\d+\\.\\d+(-alpha\\.\\d+)?$";

const SEMVER_TAG = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
const DIGITS = /^\d+$/;

/** Parses a version tag into comparable parts, or null when it is not semver-shaped. */
function parseVersionTag(tag) {
  const match = SEMVER_TAG.exec(tag);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split(".") : null,
  };
}

/** Compares two tags in ascending version order (pre-releases before their matching stable). */
export function compareVersionTags(a, b) {
  const pa = parseVersionTag(a);
  const pb = parseVersionTag(b);
  if (!pa || !pb) {
    if (a === b) return 0;
    return a < b ? -1 : 1;
  }
  if (pa.major !== pb.major) return pa.major - pb.major;
  if (pa.minor !== pb.minor) return pa.minor - pb.minor;
  if (pa.patch !== pb.patch) return pa.patch - pb.patch;
  if (!pa.prerelease && !pb.prerelease) return a < b ? -1 : a > b ? 1 : 0;
  if (!pa.prerelease) return 1;
  if (!pb.prerelease) return -1;
  const len = Math.min(pa.prerelease.length, pb.prerelease.length);
  for (let i = 0; i < len; i++) {
    const ia = pa.prerelease[i];
    const ib = pb.prerelease[i];
    if (ia === ib) continue;
    const na = DIGITS.test(ia);
    const nb = DIGITS.test(ib);
    if (na && nb) return Number(ia) - Number(ib);
    if (na) return -1;
    if (nb) return 1;
    return ia < ib ? -1 : 1;
  }
  if (pa.prerelease.length !== pb.prerelease.length) {
    return pa.prerelease.length - pb.prerelease.length;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

function runGit(args, cwd) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

/**
 * Finds every tag matching `pattern` that holds every commit in `commits`,
 * sorted in ascending version order. Fails closed if `git fetch --tags` fails
 * (unless `fetch: false`) or if any commit cannot be resolved.
 */
export function findHoldingTags({
  commits,
  pattern = DEFAULT_TAG_PATTERN,
  cwd = process.cwd(),
  fetch = true,
}) {
  if (!Array.isArray(commits) || commits.length === 0) {
    return { ok: false, error: "At least one merge commit is required." };
  }
  let regex;
  try {
    regex = new RegExp(pattern);
  } catch (error) {
    return { ok: false, error: `Invalid tag pattern: ${error instanceof Error ? error.message : String(error)}` };
  }
  if (fetch) {
    try {
      runGit(["fetch", "--tags"], cwd);
    } catch (error) {
      return {
        ok: false,
        error: `git fetch --tags failed: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  }

  const resolved = [];
  for (const commit of commits) {
    const trimmed = String(commit ?? "").trim();
    if (!trimmed) {
      return { ok: false, error: "Empty commit argument." };
    }
    try {
      const full = runGit(["rev-parse", "--verify", "--quiet", `${trimmed}^{commit}`], cwd).trim();
      if (!full) return { ok: false, error: `Unknown commit: ${trimmed}` };
      resolved.push(full);
    } catch {
      return { ok: false, error: `Unknown commit: ${trimmed}` };
    }
  }

  let intersection = null;
  for (const sha of resolved) {
    let raw;
    try {
      raw = runGit(["tag", "--contains", sha], cwd);
    } catch (error) {
      return {
        ok: false,
        error: `git tag --contains ${sha} failed: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
    const tagsForSha = new Set(
      raw
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0 && regex.test(line)),
    );
    if (intersection === null) {
      intersection = tagsForSha;
    } else {
      for (const tag of intersection) {
        if (!tagsForSha.has(tag)) intersection.delete(tag);
      }
    }
  }

  const tags = [...(intersection ?? [])].sort(compareVersionTags);
  return {
    ok: true,
    commits: resolved,
    pattern,
    tags,
    earliest: tags[0] ?? null,
    holds: tags.length > 0,
  };
}

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      commit: { type: "string", multiple: true },
      pattern: { type: "string", default: DEFAULT_TAG_PATTERN },
      cwd: { type: "string", default: process.cwd() },
      "no-fetch": { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
  });
  if (values.help) {
    console.log(
      [
        "Usage: node scripts/intake/release-holds.mjs [--pattern REGEX] [--no-fetch] [--cwd DIR] <commit>...",
        "       node scripts/intake/release-holds.mjs --commit <sha> [--commit <sha>] [--pattern REGEX]",
        "Runs git fetch --tags (unless --no-fetch) and prints JSON with matching tags holding every commit in version order.",
      ].join("\n"),
    );
    return;
  }
  const commits = [...(values.commit ?? []), ...positionals];
  const result = findHoldingTags({
    commits,
    pattern: values.pattern,
    cwd: values.cwd,
    fetch: !values["no-fetch"],
  });
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}
