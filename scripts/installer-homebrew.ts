import assert from "node:assert/strict";
import { join } from "node:path";

export function installerHomebrewEnvironment(env: NodeJS.ProcessEnv, work: string): NodeJS.ProcessEnv {
  return {
    ...env,
    HOMEBREW_NO_AUTO_UPDATE: "1", HOMEBREW_NO_INSTALL_FROM_API: "1",
    HOMEBREW_NO_ANALYTICS: "1", HOMEBREW_NO_ENV_HINTS: "1",
    HOMEBREW_CACHE: join(work, "homebrew-cache"), HOMEBREW_LOGS: join(work, "homebrew-logs"),
    HOMEBREW_TEMP: join(work, "homebrew-tmp"),
    GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
  };
}

/** Homebrew's own default for `HOMEBREW_CORE_GIT_REMOTE` (its `brew.sh`). */
const HOMEBREW_CORE_DEFAULT_GIT_REMOTE = "https://github.com/Homebrew/homebrew-core";

/** Resolve Homebrew's real prerequisite before GitHub points at the fixture server. */
export function prepareInstallerHomebrew(
  brewPath: string,
  env: NodeJS.ProcessEnv,
  run: (command: string, args: string[], options: { env: NodeJS.ProcessEnv; timeout: number }) => string,
): { repository: string; commit: string } {
  const options = { env, timeout: 180_000 };
  const brew = (args: string[]) => run(brewPath, args, options);
  const taps = () => brew(["tap"]).split("\n");
  const repository = brew(["--repository", "homebrew/core"]).split("\n").at(-1)!;
  // The full core tap is needed with the API disabled even for a cask-only
  // upgrade. Do not replace it with an empty tap or bypass Homebrew's check.
  // A guest image without the tap gets the tap's newest commit only: every
  // formula and metadata file Homebrew reads, about 13 MB. `brew tap` clones
  // all 1.4 GB of history, which took seven minutes on the Mac mini's virtual
  // Mac and passed fifteen in release run 47006533527. The clone takes `brew
  // tap`'s own options and Homebrew's own core address: Homebrew trusts the
  // core tap's formulae, which a cask upgrade reads, only when the tap's
  // origin is that address. Only `brew update` refuses a shallow core tap, and
  // the check never runs it (HOMEBREW_NO_AUTO_UPDATE).
  if (!taps().includes("homebrew/core")) {
    const remote = env.HOMEBREW_CORE_GIT_REMOTE || HOMEBREW_CORE_DEFAULT_GIT_REMOTE;
    run(
      "/usr/bin/git",
      ["clone", "--depth=1", "--origin=origin", "--template=", "--config", "core.fsmonitor=false",
        "--end-of-options", remote, repository],
      { env, timeout: 900_000 },
    );
  }
  assert(taps().includes("homebrew/core"), "Homebrew core must be present before GitHub is redirected");
  const commit = run("/usr/bin/git", ["-C", repository, "rev-parse", "HEAD"], options);
  return { repository, commit };
}

/**
 * Trust the disposable tap before the check reads its casks' download paths.
 * Homebrew 6 refuses to load a cask from an untrusted tap (docs.brew.sh/Tap-Trust; release
 * run 40977317374), and 6.0.0 cannot trust single casks of a tap cloned from a local path,
 * so the whole disposable tap is trusted. A Homebrew without the `trust` command loads
 * tapped casks as before. The trust store follows HOME, so it stays in the check's scratch home.
 */
export function trustInstallerTap(
  brewPath: string,
  env: NodeJS.ProcessEnv,
  run: (command: string, args: string[], options: { env: NodeJS.ProcessEnv; timeout: number }) => string,
  tap: string,
): boolean {
  const options = { env, timeout: 180_000 };
  if (!run(brewPath, ["commands", "--quiet"], options).split("\n").includes("trust")) return false;
  run(brewPath, ["trust", "--tap", tap], options);
  return true;
}
