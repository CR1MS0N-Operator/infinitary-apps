import { findOnPath } from "@core/userBin";
import * as m from "@shared/i18n/messages.generated";

/**
 * What an installed Linux app checks before it opens its window
 * (docs/linux-packages.md, "What the app checks at start"). Each Linux
 * package requires the system's git and keeps Chromium's sandbox on wherever
 * the system lets it; an AppImage can promise neither, and a launcher turns
 * the sandbox off where it cannot start, as in a container, so the app asks
 * instead: quit, the default, or open anyway.
 */

export type StartupAsk = {
  readonly id: "git" | "sandbox";
  readonly message: string;
  readonly detail: string;
};

export const STARTUP_ASK_BUTTONS = { quit: "Quit", open: "Open anyway" } as const;

export const GIT_ASK: StartupAsk = {
  id: "git",
  message: "Infinitary needs git. Install it, then open Infinitary again.",
  detail:
    "Infinitary keeps each task's work apart with git, and this computer does not have it. Your system's software app can install git.",
};

/** An AppImage's launcher turns the sandbox off wherever it cannot make a user namespace, where the package would keep it on. */
export const SANDBOX_ASK: StartupAsk = {
  id: "sandbox",
  message: "Infinitary cannot turn its sandbox on here.",
  detail:
    "The sandbox keeps web pages and cards apart from the rest of your computer. The Infinitary package for your system keeps it on: install that one instead.",
};

/**
 * A package's launcher turns the sandbox off only where the system gives it
 * no way to start, so its words point to no other package. Worded when asked,
 * in the language the app started in.
 */
export function packageSandboxAsk(): StartupAsk {
  return { ...SANDBOX_ASK, detail: m.dialogSandboxOffPackageDetail() };
}

export type StartupFacts = {
  readonly platform: string;
  readonly packaged: boolean;
  /** The search path the app's children will run with. */
  readonly searchPath: string;
  readonly sandboxOff: boolean;
  /** It runs from an AppImage (its runtime sets APPIMAGE), not a package. */
  readonly appImage: boolean;
};

/** The questions this start must ask, in order; none on a Mac or an unpackaged run. */
export function startupAsks(facts: StartupFacts): StartupAsk[] {
  if (facts.platform !== "linux" || !facts.packaged) return [];
  const asks: StartupAsk[] = [];
  if (!findOnPath("git", { PATH: facts.searchPath })) asks.push(GIT_ASK);
  if (facts.sandboxOff) asks.push(facts.appImage ? SANDBOX_ASK : packageSandboxAsk());
  return asks;
}

/**
 * Asks each question in turn; true when the person chose to open anyway
 * every time (or nothing needed asking), false when they chose to quit.
 */
export async function answerStartupAsks(
  asks: readonly StartupAsk[],
  ask: (question: StartupAsk) => Promise<"quit" | "open">,
): Promise<boolean> {
  for (const question of asks) {
    if ((await ask(question)) === "quit") return false;
  }
  return true;
}
