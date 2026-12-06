import { type AccountView, standingCutOff } from "@shared/accounts";
import type { ComputerSignIns } from "@shared/signIns";
import { CUT_OFF_REFUSED, CUT_OFF_SIGNED_OUT } from "../accounts/credentialHealth";
import type { AccountAttachment } from "../orchestrator/crewSupervisorOptions";
import { accountKey } from "../placed/placedAccounts";
import {
  type AccountPool,
  AccountSelector,
  type AccountSelectorOptions,
} from "../routing/accountRouter";
import type { PoolChoice } from "../routing/computerPool";

/**
 * Account choice for every computer by one rule (docs/quota.md, "Which
 * account serves"; docs/helper.md, "A task's model"): the home's own
 * accounts and each computer that runs work's are chosen by the same
 * `AccountSelector` and `selectAccount`, the home's over its vault and a
 * computer's over what it last said of its sign-ins (`reportedAccountPool`).
 * Only the home picks, so it keeps what a pick leaves behind - when each
 * account was last picked - for every computer's accounts alike.
 */

/**
 * When the home last picked each account of a computer that runs work, by
 * its key (`accountKey`): the round-robin cursor `selectAccount` reads
 * among accounts whose allowance is unknown or tied. A computer does not
 * keep it, since the home makes the pick. Held in memory: after a restart
 * equal accounts start again in the order the computer lists them.
 */
export class SelectionMarks {
  private readonly at = new Map<string, number>();

  constructor(private readonly now: () => number) {}

  lastSelectedAt(key: string): number | undefined {
    return this.at.get(key);
  }

  mark(key: string): void {
    this.at.set(key, this.now());
  }
}

/** What a computer's selector reads of its report, besides the accounts. */
export type ReportedAccounts = AccountPool &
  Pick<AccountSelectorOptions, "quota" | "accountModels">;

/**
 * A computer that runs work's accounts as the selector reads them, from
 * what it last said (`ComputerSignIns`): each row's on switch, sign-in,
 * pin and Use on; a missing or outdated client (the row's `detail`) and
 * a standing refusal or lost sign-in withhold it, as the home's vault
 * withholds its own (`AccountVault.withheldReason`); a standing spent
 * allowance reads as no room (`heldSpent`), since the computer carries the
 * cut-off on the row while its reading keeps room; its allowance reading
 * and each account's model list are the report's own.
 */
export function reportedAccountPool(
  deviceId: string,
  said: () => ComputerSignIns | null | undefined,
  marks: SelectionMarks,
  now: () => number,
): ReportedAccounts {
  const rows = () => said()?.accounts ?? [];
  const row = (accountId: string) => rows().find((account) => account.id === accountId);
  return {
    list: (providerId) =>
      rows()
        .filter((account) => providerId === undefined || account.providerId === providerId)
        .map((account) => {
          const last = marks.lastSelectedAt(accountKey(deviceId, account.id));
          return {
            id: account.id,
            providerId: account.providerId,
            label: account.label,
            enabled: account.enabled,
            ...(last !== undefined ? { lastSelectedAt: last } : {}),
          };
        }),
    pinnedAccount: (providerId) =>
      rows().find((account) => account.pinned && account.providerId === providerId)?.id,
    connectedSync: (accountId) => {
      const account = row(accountId);
      if (!account) return false;
      return account.needsReauth === true ? false : account.connected;
    },
    withheldReason: (accountId) => {
      const account = row(accountId);
      if (!account) return undefined;
      if (account.detail !== undefined) return account.detail;
      const cutOff = standingCutOff(account, now())?.class;
      if (cutOff === "refused") return CUT_OFF_REFUSED;
      if (cutOff === "signed_out") return CUT_OFF_SIGNED_OUT;
      return undefined;
    },
    heldSpent: (accountId) => {
      const account = row(accountId);
      return account !== undefined && standingCutOff(account, now())?.class === "no_headroom";
    },
    markSelected: (accountId) => marks.mark(accountKey(deviceId, accountId)),
    limitedToSync: (accountId) => row(accountId)?.useOn,
    quota: { latest: () => said()?.quota ?? undefined },
    accountModels: () => {
      // A computer too old to list what it serves lists nothing: every
      // account of the provider stands in, as before it listed.
      const served = said()?.served;
      return served?.map((entry) => ({
        accountId: entry.accountId,
        models: entry.models.map((model) => ({ provider: model.provider, id: model.id })),
      }));
    },
  };
}

export type AccountSelectorsOptions = {
  /** The home's own selector, over its vault. */
  home: AccountSelector;
  /** What each computer that runs work last said of its sign-ins (`DeviceSignIns.lastSaid`). */
  said: (deviceId: string) => ComputerSignIns | null;
  /** The project a task is in (`AccountSelectorOptions.projectOf`), the same on every computer. */
  projectOf: (taskId: string) => string | null;
  decisions: AccountSelectorOptions["decisions"];
  marks: SelectionMarks;
  now: () => number;
};

/**
 * Every computer's selector, as the computer port names a computer
 * (`ComputerPort.at`): null is the home's, an id a computer that runs
 * work's, each choosing by the same rule over its own accounts.
 */
export class AccountSelectors {
  private readonly there = new Map<string, AccountSelector>();

  constructor(private readonly options: AccountSelectorsOptions) {}

  /** The selector for the home (null) or the computer with that id, over its last report. */
  at(deviceId: string | null): AccountSelector {
    if (deviceId === null) return this.options.home;
    let selector = this.there.get(deviceId);
    if (!selector) {
      selector = this.over(deviceId, () => this.options.said(deviceId));
      this.there.set(deviceId, selector);
    }
    return selector;
  }

  /**
   * A selector for a computer over a report other than its last one, such
   * as the facts an Automatic placement just asked of it.
   */
  over(deviceId: string, said: () => ComputerSignIns | null | undefined): AccountSelector {
    const { quota, accountModels, ...pool } = reportedAccountPool(
      deviceId,
      said,
      this.options.marks,
      this.options.now,
    );
    return new AccountSelector({
      pool,
      quota,
      ...(accountModels ? { accountModels } : {}),
      // The first mate never runs on a computer that runs work.
      flagshipAccountId: () => null,
      decisions: this.options.decisions,
      projectOf: this.options.projectOf,
      now: this.options.now,
      recordAs: { computer: deviceId, key: (accountId) => accountKey(deviceId, accountId) },
    });
  }
}

/**
 * The crew's account attachment as every computer's selectors answer it
 * (`AccountAttachment`): each pick, resume, label and serving state on the
 * computer the task runs on, null for the home; whether one of this Mac's
 * accounts serves a model now stays the home's selector's.
 */
export function selectorsAttachment(
  selectors: AccountSelectors,
): Pick<
  AccountAttachment,
  | "selectForSpawn"
  | "pickForSpawn"
  | "reselectForResume"
  | "labelOf"
  | "providerOf"
  | "servingState"
  | "serves"
  | "offersModel"
  | "activeAccount"
> {
  const home = selectors.at(null);
  return {
    selectForSpawn: (taskId, provider, crew, deviceId) =>
      selectors.at(deviceId ?? null).selectForSpawn(taskId, provider, crew),
    pickForSpawn: (taskId, provider, crew, deviceId) =>
      selectors.at(deviceId ?? null).pickForSpawn(taskId, provider, crew),
    reselectForResume: (taskId, accountId, model, deviceId) =>
      selectors.at(deviceId ?? null).reselectForResume(taskId, accountId, model),
    labelOf: (accountId, deviceId) => selectors.at(deviceId ?? null).labelOf(accountId),
    providerOf: (accountId, deviceId) => selectors.at(deviceId ?? null).providerOf(accountId),
    servingState: (deviceId) => selectors.at(deviceId ?? null).servingState(),
    serves: (accountId, model, taskId) => home.servesNow(accountId, model, home.projectOf(taskId)),
    offersModel: (accountId, model, deviceId) =>
      selectors.at(deviceId ?? null).offersModel(accountId, model),
    activeAccount: (providerId, deviceId) =>
      selectors.at(deviceId ?? null).activeAccount(providerId),
  };
}

/**
 * How a computer's routing pool binds its accounts (`PoolChoice`), from its
 * selector: an account serves while the selector offers it to the task
 * (`AccountSelector.offers`), and each provider and model takes the
 * account a crewmate's pick there would bind now (`crewAccount`), passing
 * over the accounts `passing` names for that model.
 */
export function choiceThere(
  selector: AccountSelector,
  signIns: ComputerSignIns | null | undefined,
  taskId?: string,
  passing?: (key: string, account: string) => boolean,
): PoolChoice {
  const passed = (provider: string, model: string | undefined) => {
    if (!passing || model === undefined) return undefined;
    const key = `${provider}/${model}`;
    return (signIns?.accounts ?? [])
      .filter((account) => account.providerId === provider && passing(key, account.id))
      .map((account) => account.id);
  };
  return {
    serves: (account) => selector.offers(account.id, taskId),
    account: (provider, model) =>
      selector.crewAccount(provider, model, undefined, taskId, passed(provider, model)),
  };
}

/**
 * The account a cut-off alone keeps from serving a task on a computer,
 * when nothing else there serves: a task for that computer waits for it, as
 * a task on a cut-off account here does, rather than failing to start.
 * Undefined when something there serves, or nothing would serve even
 * without a cut-off.
 */
export function heldThere(
  signIns: ComputerSignIns | null | undefined,
  nowMs: number,
): AccountView | undefined {
  const accounts = signIns?.accounts ?? [];
  const open = (account: AccountView) =>
    account.enabled &&
    account.connected &&
    account.needsReauth !== true &&
    account.detail === undefined;
  if (accounts.some((account) => open(account) && standingCutOff(account, nowMs) === undefined))
    return undefined;
  return accounts.find((account) => open(account) && standingCutOff(account, nowMs) !== undefined);
}
