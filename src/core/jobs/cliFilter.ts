import { spawn } from "node:child_process";
import { accessSync, constants, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { hostEnv } from "../hostEnv";
import { hostPlatform } from "../platform";

/**
 * The semantic CLI output filter seam (INA2-48 Piece 6): JobManager hands a
 * finished command's raw output to the bundled zero-dependency Go filter
 * (`cli-filter/`, built by `scripts/build-cli-filter.ts`) for the command
 * families whose output is mostly passing-test noise, and shows the model
 * the filtered text instead. The filter preserves every failure line and
 * stack trace; JobManager keeps the full raw output in the overflow file.
 *
 * Filtering is optional at every step: an unknown command, a missing
 * binary, a filter that fails or answers nothing all pass the raw output
 * through exactly as unfiltered commands are shown today.
 */
export type CliFilterFamily = "vitest" | "cargo" | "gotest" | "tsc" | "gitdiff";

/**
 * The filter family a command belongs to, from the command line as written,
 * or undefined when the command is not a known noisy family. Matching keys
 * on whole words, so a word that merely contains a family name inside it
 * (`latest`, `contest`) never matches.
 */
export function cliFilterFamily(command: string): CliFilterFamily | undefined {
  if (/\bgit\s+diff\b/.test(command)) return "gitdiff";
  if (/\bcargo\s+test\b/.test(command)) return "cargo";
  if (/\bgo\s+test\b/.test(command)) return "gotest";
  if (/\btsc\b/.test(command)) return "tsc";
  // `pnpm test` and its siblings name no runner in the command line, so the
  // package-manager test invocation itself is the match; the filter's vitest
  // rules are the generic JavaScript test-output rules.
  if (
    /\b(?:vitest|jest)\b/.test(command) ||
    /(?:^|[\s;&|])(?:pnpm|npm|yarn|bun)\s+(?:run\s+)?test\b/.test(command)
  ) {
    return "vitest";
  }
  return undefined;
}

/**
 * Runs the filter over one command's full raw output. Resolves with the
 * filtered text, or undefined when the filter could not run, failed, or
 * answered nothing for nonempty input: the caller then shows the raw
 * output. The command's own exit code is only passed through so the filter
 * can be conservative on failing runs; it is never the filter's to change.
 */
export function runCliFilter(
  binary: string,
  family: CliFilterFamily,
  exitCode: number,
  raw: string,
  timeoutMs = 15_000,
): Promise<string | undefined> {
  return new Promise((settle) => {
    let settled = false;
    const done = (value: string | undefined) => {
      if (settled) return;
      settled = true;
      settle(value);
    };
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(binary, ["--family", family, "--exit-code", String(exitCode)], {
        env: hostEnv(),
        windowsHide: true,
        stdio: ["pipe", "pipe", "ignore"],
      });
    } catch {
      done(undefined);
      return;
    }
    const chunks: Buffer[] = [];
    // A wedged filter must never wedge the finished command's answer: past
    // the timeout it is killed and the caller shows the raw output.
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        // Already gone; the close handler settles either way.
      }
      done(undefined);
    }, timeoutMs);
    timer.unref?.();
    child.stdout?.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.once("error", () => {
      clearTimeout(timer);
      done(undefined);
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) return done(undefined);
      const filtered = Buffer.concat(chunks).toString("utf8");
      // Empty output for nonempty input means the filter failed, not that
      // the command printed nothing worth showing.
      if (filtered.trim() === "" && raw.trim() !== "") return done(undefined);
      done(filtered);
    });
    child.stdin?.on("error", () => done(undefined));
    child.stdin?.end(raw);
  });
}

/**
 * Where the bundled filter binary lives: outside `app.asar` beside bundled
 * git (`Contents/Resources/cli-filter/` in a packaged app,
 * `vendor/cli-filter/` in a development checkout), resolved the same way as
 * the Tailscale helper (`src/core/tailscale/binary.ts`). Absent means no
 * filtering: every command passes through raw.
 */
export interface CliFilterBinaryLocation {
  readonly packaged: boolean;
  readonly resourcesDir: string;
  readonly projectRoot?: string;
}

function isExecutable(filePath: string, platform: NodeJS.Platform): boolean {
  if (!existsSync(filePath)) return false;
  if (platform === "win32") return true;
  try {
    accessSync(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function resolveCliFilterBinary(
  app: CliFilterBinaryLocation,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = hostPlatform(),
  arch: string = process.arch,
): string | null {
  if (!app.packaged) {
    const override = env.INFINITARY_CLI_FILTER_BIN?.trim();
    if (override) {
      if (override === "none") return null;
      const resolved = resolve(override);
      return isExecutable(resolved, platform) ? resolved : null;
    }
  }
  const binaryName = platform === "win32" ? "infinitary-cli-filter.exe" : "infinitary-cli-filter";
  const normalizedArch = arch === "arm64" ? "arm64" : "x64";
  const base = app.packaged
    ? join(app.resourcesDir, "cli-filter")
    : join(app.projectRoot ?? process.cwd(), "vendor", "cli-filter");
  const candidate = join(base, `${platform}-${normalizedArch}`, binaryName);
  return isExecutable(candidate, platform) ? candidate : null;
}
