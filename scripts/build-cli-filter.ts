#!/usr/bin/env node
/**
 * Builds the bundled semantic CLI output filter (`cli-filter/`, a
 * zero-dependency Go program using only the standard library) into
 * `vendor/cli-filter/<platform>-<arch>/infinitary-cli-filter[.exe]`, beside
 * bundled git and the Tailscale helper. Compiled with `CGO_ENABLED=0`,
 * `-trimpath`, and `-ldflags="-s -w"`, cross-compiled per target.
 *
 * Packaging runs this before electron-builder; a development checkout
 * without the binary simply runs unfiltered (JobManager passes output
 * through), so nothing here runs at install time.
 */
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export type CliFilterTarget = {
  readonly platform: "darwin" | "linux" | "win32";
  readonly arch: "arm64" | "x64";
  readonly goos: "darwin" | "linux" | "windows";
  readonly goarch: "arm64" | "amd64";
  readonly binary: "infinitary-cli-filter" | "infinitary-cli-filter.exe";
};

export const CLI_FILTER_TARGETS: readonly CliFilterTarget[] = [
  { platform: "darwin", arch: "arm64", goos: "darwin", goarch: "arm64", binary: "infinitary-cli-filter" },
  { platform: "darwin", arch: "x64", goos: "darwin", goarch: "amd64", binary: "infinitary-cli-filter" },
  { platform: "linux", arch: "x64", goos: "linux", goarch: "amd64", binary: "infinitary-cli-filter" },
  { platform: "linux", arch: "arm64", goos: "linux", goarch: "arm64", binary: "infinitary-cli-filter" },
  { platform: "win32", arch: "x64", goos: "windows", goarch: "amd64", binary: "infinitary-cli-filter.exe" },
];

function selectTargets(args: readonly string[]): readonly CliFilterTarget[] {
  if (args.includes("--all")) return CLI_FILTER_TARGETS;
  const targetArg = args.find((a) => a.startsWith("--target="))?.slice("--target=".length);
  if (targetArg) {
    const matched = CLI_FILTER_TARGETS.filter((t) => `${t.platform}-${t.arch}` === targetArg);
    if (matched.length === 0) {
      throw new Error(`Unknown CLI filter target: ${targetArg}`);
    }
    return matched;
  }
  // Mirror the Tailscale helper's default: a Mac host builds both darwin
  // architectures because the universal app ships to Intel and Apple
  // silicon alike; every other host builds only its own.
  if (process.platform === "darwin") {
    return CLI_FILTER_TARGETS.filter((t) => t.platform === "darwin");
  }
  const hostArch = process.arch === "arm64" ? "arm64" : "x64";
  const matched = CLI_FILTER_TARGETS.filter(
    (t) => t.platform === process.platform && t.arch === hostArch,
  );
  return matched.length > 0 ? matched : CLI_FILTER_TARGETS.slice(0, 1);
}

export function buildCliFilter(root: string, args: readonly string[] = []): void {
  const filterDir = join(root, "cli-filter");
  try {
    execFileSync("go", ["version"], { stdio: "ignore" });
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
      throw new Error(
        "Go toolchain not found on PATH. Install Go (https://go.dev/dl/) to build the bundled CLI output filter for packaging.",
      );
    }
    throw err;
  }
  for (const target of selectTargets(args)) {
    const outDir = join(root, "vendor", "cli-filter", `${target.platform}-${target.arch}`);
    mkdirSync(outDir, { recursive: true });
    const outBin = join(outDir, target.binary);
    execFileSync("go", ["build", "-trimpath", "-ldflags=-s -w", "-o", outBin, "."], {
      cwd: filterDir,
      stdio: "inherit",
      env: {
        ...process.env,
        CGO_ENABLED: "0",
        GOTOOLCHAIN: "auto",
        GOOS: target.goos,
        GOARCH: target.goarch,
      },
    });
    if (target.platform !== "win32") {
      chmodSync(outBin, 0o755);
    }
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  try {
    buildCliFilter(root, process.argv.slice(2));
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
