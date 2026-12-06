import type { AccountBackend } from "../accounts/accountBackend";
import type { PiAccountBackend } from "./piAccountBackend";

export type AccountVaultOptions = {
  /** The Pi backend, named because in-process Pi has extra reach (runtimes). */
  pi?: PiAccountBackend;
  /** Every other registered backend. Pi alone is the phases 1-6 shape. */
  backends?: AccountBackend[];
  /**
   * The models a non-Pi account serves. Pi accounts report their own
   * availability from their runtime; Claude has no in-process catalog, so
   * its models come from the account's last successful catalog read, else
   * its module's shipped list (docs/model-lists.md). Each carries the name
   * that list gives it, which the Models board shows until the quota
   * catalog names it.
   */
  modelsForAccount?: (account: {
    accountId: string;
    providerId: string;
  }) => { provider: string; id: string; name?: string }[];
  /**
   * The account's own model list, when a successful read of it is in hand:
   * a Pi account then serves only the catalog ids it names. Undefined means
   * no filter - the Pi catalog as it is (docs/model-lists.md).
   */
  piModelFilter?: (accountId: string) => ReadonlySet<string> | undefined;
  /** The clock a cut-off is stamped and cleared by; production is `Date.now`. */
  now?: () => number;
  /**
   * Called before a sign-in or sign-out rewrites an account's store: the
   * Firstmate's seat stays off that account, and lets go of a client that
   * holds its store, until the returned release (W1 S9).
   */
  holdSeat?: (accountId: string) => Promise<() => void>;
  /**
   * Signs the Codex CLI out of an account's Codex home before the account
   * is removed (docs/codex-client.md); best effort, since removing the
   * folder is the guarantee.
   */
  signOutCodex?: (home: string) => Promise<void>;
};
