import { spawn } from "node:child_process";
import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import { hostEnv } from "../hostEnv";
import type { PushedWindow } from "../quota/pushedQuota";
import { resolveAgyExecutable } from "./agyExecutable";
import { buildAgyFolderLaunch, hasAntigravityTokenFile, usageEnv } from "./antigravityFolder";
import { parseUsageReport } from "./usageReport";

export { usageEnv };

/**
 * The Antigravity allowance (INF-7957, the captain's approved plan;
 * docs/antigravity-client.md, "The allowance"). The program's own
 * print-mode usage report (`agy -p /usage --output-format json`) answers
 * without starting a turn, spending any of the plan or leaving a
 * conversation behind, so it is the one read: it runs every five minutes
 * while a crewmate's turn runs on the program and whenever the person opens
 * Subscriptions or presses Recheck allowance, never while the account is
 * signed out (a signed-out program opens a browser to sign in) and with
 * the program's own automatic update switched off for the run. Nothing
 * here reads the program's saved sign-in or calls Google.
 */

/** How long the program may take to answer; its own limit, `--print-timeout`, is shorter. */
const REPORT_WAIT_MS = 30_000;

/** The program's own limit on the report, passed as `--print-timeout`. */
const PRINT_TIMEOUT = "20s";

/** How long a stopped report may take to exit before it is killed. */
export const STOP_GRACE_MS = 2_000;

/** More output than a usage report ever prints: the read stops there. */
const REPORT_OUTPUT_MAX_BYTES = 1024 * 1024;

/** How the read starts the program; a stand-in replaces it in tests. */
export type AgyUsageLaunch = (
  env: NodeJS.ProcessEnv,
) => { command: string; args: string[] } | undefined;

export const defaultAgyUsageLaunch: AgyUsageLaunch = (env) => {
  const command = resolveAgyExecutable(env);
  return command
    ? {
        command,
        args: ["-p", "/usage", "--output-format", "json", "--print-timeout", PRINT_TIMEOUT],
      }
    : undefined;
};

/** What one read found: the plan's windows, or why there are none. */
export type UsageRead =
  | { status: "ok"; windows: PushedWindow[] }
  | { status: "missing" }
  | { status: "unreadable"; detail: string };

/** Runs the program's usage report once and reads its windows. */
export async function readUsageReport(options: {
  launch?: AgyUsageLaunch;
  env?: NodeJS.ProcessEnv;
  /** The folder account's `.gemini` directory (`<account>/home/.gemini`); sets HOME/USERPROFILE and file-token storage. */
  geminiDir?: string;
  platform?: NodeJS.Platform;
  waitMs?: number;
  now?: () => number;
}): Promise<UsageRead> {
  const baseEnv = options.env ?? hostEnv();
  const folderLaunch = options.geminiDir
    ? buildAgyFolderLaunch({
        kind: "usage",
        baseArgs: [],
        geminiDir: options.geminiDir,
        printTimeout: PRINT_TIMEOUT,
        env: baseEnv,
        platform: options.platform,
      })
    : undefined;
  const env = folderLaunch ? folderLaunch.env : usageEnv(baseEnv);
  const launch = (options.launch ?? defaultAgyUsageLaunch)(env);
  if (!launch) return { status: "missing" };
  const now = options.now ?? Date.now;
  const output = await new Promise<{ code: number | null; stdout: string } | Error>((resolve) => {
    const child = spawn(launch.command, launch.args, {
      env,
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    });
    let stdout = "";
    let bytes = 0;
    // A program that ignores SIGTERM is killed, and the read ends then even
    // when a program it started still holds its output open: "close" waits
    // for every holder of the pipe, so the pipe is let go here.
    let hard: NodeJS.Timeout | undefined;
    const stop = () => {
      child.kill("SIGTERM");
      hard ??= setTimeout(() => {
        child.kill("SIGKILL");
        child.stdout?.destroy();
        resolve({ code: null, stdout });
      }, STOP_GRACE_MS);
      hard.unref?.();
    };
    const timer = setTimeout(stop, options.waitMs ?? REPORT_WAIT_MS);
    timer.unref?.();
    child.stdout?.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > REPORT_OUTPUT_MAX_BYTES) {
        stop();
        return;
      }
      stdout += chunk.toString("utf8");
    });
    child.once("error", (caught) => {
      clearTimeout(timer);
      clearTimeout(hard);
      resolve(caught);
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      clearTimeout(hard);
      resolve({ code, stdout });
    });
  });
  if (output instanceof Error) return { status: "unreadable", detail: output.message };
  // i18n-exempt: a log detail for developers
  if (output.code !== 0) return { status: "unreadable", detail: `exit ${output.code ?? "signal"}` };
  const windows = parseUsageReport(output.stdout, now());
  // i18n-exempt: a log detail for developers
  return windows ? { status: "ok", windows } : { status: "unreadable", detail: "no plan windows" };
}

/** How often the allowance is read while work runs on the program. */
export const WORKING_READ_MS = 5 * 60_000;

export type AntigravityAllowanceDeps = {
  /** The connected Antigravity accounts, each with whether a session found it signed out and its folder when own-folder. */
  accounts: () => { id: string; enabled: boolean; signedOut: boolean; geminiDir?: string }[];
  /** Keeps one window's reading for the account (`PushedQuotaStore.record`). */
  record: (accountId: string, window: PushedWindow) => void;
  /** A read while work runs kept a new reading, so the shown allowance can move. */
  onWorkingRead?: () => void;
  /** Called when a folder account's token file is missing before a usage read starts. */
  onSignedOut?: (accountId: string) => void;
  /** Optional stand-in launcher passed to the default `readUsageReport` when `read` is omitted. */
  launch?: AgyUsageLaunch;
  read?: (account?: { id: string; geminiDir?: string }) => Promise<UsageRead>;
  now?: () => number;
  /** Starts a repeating timer and answers how to stop it; a stand-in replaces it in tests. */
  every?: (run: () => void, ms: number) => () => void;
};

const defaultEvery = (run: () => void, ms: number) => {
  const timer = setInterval(run, ms);
  timer.unref?.();
  return () => clearInterval(timer);
};

/**
 * Reads the allowance while work runs and on the person's press. The
 * program keeps one sign-in for the whole user, so one report answers for
 * the one account (`MACHINE_LOGINS`); a read asked while one runs waits
 * for that read.
 */
export class AntigravityAllowance {
  private inFlight: Promise<boolean> | undefined;
  private lastReadAt: number | undefined;
  private running = 0;
  private stopTimer: (() => void) | undefined;

  constructor(private readonly deps: AntigravityAllowanceDeps) {}

  /**
   * Opening Subscriptions or pressing Recheck allowance: read now, once.
   * True when the read kept a new reading, so the allowance shown moves.
   */
  onPress(): Promise<boolean> {
    return this.read();
  }

  /**
   * A crewmate's turn on the program started (true) or ended (false). While
   * any turn runs the allowance is read every five minutes, and a turn
   * that starts more than five minutes after the last reading reads at once.
   */
  onTurn(running: boolean): void {
    if (!running) {
      this.running = Math.max(0, this.running - 1);
      if (this.running === 0) {
        this.stopTimer?.();
        this.stopTimer = undefined;
      }
      return;
    }
    this.running += 1;
    if (this.running > 1) return;
    this.stopTimer = (this.deps.every ?? defaultEvery)(() => this.workingRead(), WORKING_READ_MS);
    const now = (this.deps.now ?? Date.now)();
    if (this.lastReadAt === undefined || now - this.lastReadAt >= WORKING_READ_MS) {
      this.workingRead();
    }
  }

  private workingRead(): void {
    void this.read().then((kept) => {
      if (kept) this.deps.onWorkingRead?.();
    });
  }

  private read(): Promise<boolean> {
    if (this.inFlight) return this.inFlight;
    const account = this.deps
      .accounts()
      .find((candidate) => candidate.enabled && !candidate.signedOut);
    if (!account) return Promise.resolve(false);
    if (account.geminiDir && !hasAntigravityTokenFile(account.geminiDir)) {
      this.deps.onSignedOut?.(account.id);
      return Promise.resolve(false);
    }
    this.inFlight = (async () => {
      const read = await (
        this.deps.read ??
        (() =>
          readUsageReport({
            geminiDir: account.geminiDir,
            ...(this.deps.launch ? { launch: this.deps.launch } : {}),
          }))
      )(account).catch(
        // i18n-exempt: a log detail for developers
        (): UsageRead => ({ status: "unreadable", detail: "the read failed" }),
      );
      if (read.status !== "ok") return false;
      this.lastReadAt = (this.deps.now ?? Date.now)();
      for (const window of read.windows) this.deps.record(account.id, window);
      return true;
    })().finally(() => {
      this.inFlight = undefined;
    });
    return this.inFlight;
  }
}

/** The vault accounts the allowance reads for. */
export function antigravityAccounts(
  list: () => { id: string; providerId: string; enabled: boolean }[],
  signedOut: (accountId: string) => boolean,
  geminiDir?: (accountId: string) => string | undefined,
): () => { id: string; enabled: boolean; signedOut: boolean; geminiDir?: string }[] {
  return () =>
    list()
      .filter((account) => account.providerId === ANTIGRAVITY_PROVIDER_ID)
      .map((account) => {
        const dir = geminiDir?.(account.id);
        return {
          id: account.id,
          enabled: account.enabled,
          signedOut: signedOut(account.id),
          ...(dir ? { geminiDir: dir } : {}),
        };
      });
}
