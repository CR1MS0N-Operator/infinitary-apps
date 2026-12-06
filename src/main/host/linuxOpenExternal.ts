import { spawn } from "node:child_process";
import { hostEnv } from "@core/hostEnv";
import * as m from "@shared/i18n/messages.generated";

/**
 * How long to watch `xdg-open` for an immediate failure before assuming it
 * launched a browser that stays in the foreground. Electron's own Linux
 * `shell.openExternal` spawns `xdg-open` fire-and-forget and resolves even
 * when `xdg-open` exits 3 ("no method available") or is missing from PATH.
 */
export const LINUX_OPEN_EARLY_EXIT_MS = 1_500;

export type LinuxOpenExternalOptions = {
  command?: string;
  env?: NodeJS.ProcessEnv;
  earlyExitMs?: number;
};

/**
 * Open a URL on Linux via `xdg-open` using `hostEnv()`. Rejects with a catalog
 * message when the binary cannot be spawned or exits non-zero within
 * `earlyExitMs`; resolves on exit 0 or once `xdg-open` has stayed alive past
 * the early-exit window.
 */
export function openExternalOnLinux(
  url: string,
  options: LinuxOpenExternalOptions = {},
): Promise<void> {
  const command = options.command ?? "xdg-open";
  const env = options.env ?? hostEnv();
  const earlyExitMs = options.earlyExitMs ?? LINUX_OPEN_EARLY_EXIT_MS;

  return new Promise<void>((resolve, reject) => {
    const child = spawn(command, [url], {
      env,
      stdio: "ignore",
      detached: true,
    });

    let settled = false;

    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.off("error", onError);
      child.off("exit", onExit);
      if (error) reject(error);
      else resolve();
    };

    const onError = (caught: NodeJS.ErrnoException) => {
      const code = caught.code ? ` (${caught.code})` : "";
      console.warn(`[infinitary] ${command} could not start${code}: ${caught.message}`);
      finish(new Error(m.accountsConnectOpenFailed()));
    };

    const onExit = (code: number | null, signal: NodeJS.Signals | null) => {
      if (code === 0) {
        child.unref();
        finish();
        return;
      }
      console.warn(
        `[infinitary] ${command} failed with ${signal ? `signal ${signal}` : `exit code ${code ?? "unknown"}`}`,
      );
      finish(new Error(m.accountsConnectOpenFailed()));
    };

    const timer = setTimeout(() => {
      child.unref();
      finish();
    }, earlyExitMs);

    child.on("error", onError);
    child.on("exit", onExit);
  });
}
