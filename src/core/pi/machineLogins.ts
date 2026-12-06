import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import { HERE } from "@shared/deviceNames";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import type { AccountLoginRequest, AccountRef } from "../accounts/accountBackend";

/**
 * The providers whose sign-in runs their vendor's own program on this
 * computer, by the name their words use: Claude Code, and the installed
 * Antigravity (docs/antigravity-client.md). Each runs one sign-in at a time.
 * Antigravity's accounts stand on the one login that program keeps for the
 * whole user, so it has one account at most; each Claude account keeps its
 * login in a config folder of its own (docs/claude-client.md).
 */
// i18n-exempt: product names, and the start of an Error the sign-in throws, as main's Claude one
const MACHINE_LOGINS: Readonly<
  Record<string, { name: string; aSignIn: string; oneAccount: boolean }>
> = {
  [CLAUDE_PROVIDER_ID]: { name: "Claude", aSignIn: "A Claude sign-in", oneAccount: false },
  [ANTIGRAVITY_PROVIDER_ID]: {
    name: "Antigravity",
    aSignIn: "An Antigravity sign-in",
    oneAccount: true,
  },
};

/** The one sign-in each machine-login provider may run at a time (`AccountVault`). */
export class MachineLogins {
  private readonly running = new Set<string>();

  /** Refuses connecting a second account to a provider that keeps one login. */
  refuseSecond(providerId: string, connected: number): void {
    const machine = MACHINE_LOGINS[providerId];
    if (machine?.oneAccount && connected > 0) {
      throw new Error(`${machine.name} uses the login already on ${HERE.this}.`);
    }
  }

  /**
   * Holds the provider's one sign-in, or refuses a second while it runs.
   * Answers its release, or nothing for a provider with no machine login.
   */
  claim(providerId: string): (() => void) | undefined {
    const machine = MACHINE_LOGINS[providerId];
    if (!machine) return undefined;
    if (this.running.has(providerId)) {
      throw new Error(`${machine.aSignIn} is already in progress on ${HERE.this}.`);
    }
    this.running.add(providerId);
    return () => this.running.delete(providerId);
  }
}

/**
 * What a Claude sign-in holds its new login against: the other Claude
 * accounts, whose logins it may not repeat, and the account's own last
 * login, which its move from the terminal's login into a folder of its own
 * keeps (docs/claude-client.md).
 */
export function claudeLoginContext<A extends { id: string; providerId: string; login?: string }>(
  providerId: string,
  id: string,
  live: readonly A[],
  refFor: (account: A) => AccountRef,
): Pick<AccountLoginRequest, "relatedAccounts" | "formerLogin"> {
  if (providerId !== CLAUDE_PROVIDER_ID) return {};
  const login = live.find((account) => account.id === id)?.login;
  return {
    relatedAccounts: live
      .filter((account) => account.id !== id && account.providerId === providerId)
      .map(refFor),
    ...(login ? { formerLogin: login } : {}),
  };
}
