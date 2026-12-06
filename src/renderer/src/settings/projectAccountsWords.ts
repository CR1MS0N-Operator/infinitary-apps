import type { AccountView } from "@shared/accounts";
import { usedOn } from "@shared/accountUseOn";
import * as m from "@shared/i18n/messages.generated";
import { catalogEntry } from "@shared/providers";
import type { DeviceSignIns } from "@shared/signIns";
import { signInPlace, wordedPlace } from "@shared/signIns";

export function namedProjectAccount(account: AccountView, where?: string): string {
  const named = m.settingsProjectsAccountsName({
    provider: catalogEntry(account.providerId)?.name ?? account.providerId,
    account: account.label,
  });
  return where ? m.settingsProjectsAccountsThere({ account: named, where }) : named;
}

/**
 * The accounts a project's work may run on (docs/subscriptions-tab.md, "Use
 * on"), named as its Accounts row names them: by provider and label, a
 * computer's with where it is, since two providers' accounts often share a
 * label such as Personal. Undefined while no account anywhere is
 * limited, when every account serves every project and the row is not shown.
 */
export function projectAccountNames(
  own: readonly AccountView[],
  computers: readonly DeviceSignIns[],
  projectId: string,
): string[] | undefined {
  const every = [
    ...own.map((account) => ({ account, where: undefined as string | undefined })),
    ...computers.flatMap((device) =>
      (device.signIns?.accounts ?? []).map((account) => ({
        account,
        where: wordedPlace(signInPlace(device)).where,
      })),
    ),
  ];
  if (!every.some(({ account }) => account.useOn !== undefined)) return undefined;
  return every
    .filter(({ account }) => account.enabled && usedOn(account.useOn, projectId))
    .map(({ account, where }) => namedProjectAccount(account, where));
}
