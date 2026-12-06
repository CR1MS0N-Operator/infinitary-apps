import type { CutOff } from "@shared/authFailure";
import type { AccountVault } from "../pi/accountVault";

/**
 * A Claude account's client found no login before it asked the provider
 * (`ClaudeTurnFailure.loginMissing`). The client answers the same way when
 * it cannot reach its store - macOS refusing its Keychain lookup, say - so
 * the account's store is read again here, and only a store that holds no
 * login records the lost sign-in, by the computer's own cut-off rule
 * (`noteCutOff`). One that still holds the login, or cannot be read, keeps
 * what that read says: connected, or degraded with the read's own reason,
 * never signed out (docs/claude-client.md).
 */
export async function checkMissingLogin(
  vault: Pick<AccountVault, "get" | "health">,
  accountId: string,
  noteCutOff: (accountId: string, cutOff: CutOff) => void,
): Promise<void> {
  if (!vault.get(accountId)) return;
  const health = await vault.health(accountId, { refresh: true });
  if (health.state === "unsigned") noteCutOff(accountId, { class: "signed_out" });
}
