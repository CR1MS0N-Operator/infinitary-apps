/**
 * The holds on one model of an account, and the wakes they send
 * (docs/quota.md, "A hold on one model" and "A hold on a rate-limited
 * model"; docs/inbox.md, "A lane on a rate-limited model"). Moved out of
 * `IdleLadder`, whose file had reached the size check's warning line, so the
 * hold's own owner writes its words and files its wake.
 *
 * A spend allowance and a rate limit read the same way here: one model of
 * the account pauses alone while the account's other models serve. They
 * differ in what ends them - a reset for spent credits, the provider's own
 * wait for a rate limit - and both name that end as `resetsAt`.
 */
import type { CutOffClass } from "@shared/authFailure";
import type { AccountServeability, IdleLadder } from "./idleLadder";
import { cutOffOnce, modelHoldKey, providerCutOffWake } from "./outageWakes";
import type { IdleRule } from "./reportSort";
import type { TypedWake, WakeTask } from "./wakes";

/** A hold standing on one model of an account, as `heldBy` names it. */
export type ModelHoldCutOff = {
  class: CutOffClass;
  since: number;
  resetsAt?: number;
  model: string;
  slowDown?: true;
};

/** The cut-off `heldBy` returns: the account's, or one on its model. */
export type HeldByCutOff = {
  class: CutOffClass;
  since: number;
  resetsAt?: number;
  model?: string;
  slowDown?: true;
};

/**
 * The hold on one model of an account (`IdleLadder.heldBy`'s second
 * question): a spent allowance that names its reset, else the provider's
 * slow-down that names its wait's end. Absent when neither stands.
 */
export function modelHoldOf(
  serveability: AccountServeability | undefined,
  account: string,
  model: string,
): ModelHoldCutOff | undefined {
  const credits = serveability?.modelHeld?.(account, model);
  if (credits)
    return { class: "no_headroom", since: credits.since, resetsAt: credits.resetsAt, model };
  const slowed = serveability?.slowDownHeld?.(account, model);
  return slowed
    ? { class: "no_headroom", since: slowed.since, resetsAt: slowed.endsAt, model, slowDown: true }
    : undefined;
}

/**
 * The slow-down standing on a task's own model: the lane is not attempted
 * until its wait ends, and its kept row is due then rather than each
 * stepping the retry ladder (`docs/inbox.md`, "A lane on a rate-limited
 * model").
 */
export function slowDownHeldBy(
  ladder: Pick<IdleLadder, "accountOf" | "modelOf" | "serveabilityOf">,
  taskId: string,
): { account: string; model: string; endsAt: number } | undefined {
  const account = ladder.accountOf(taskId);
  const model = ladder.modelOf(taskId);
  if (!account || !model) return undefined;
  const held = ladder.serveabilityOf()?.slowDownHeld?.(account, model);
  return held ? { account, model, endsAt: held.endsAt } : undefined;
}

/** What the model-hold wakes read and file, so nothing else in the ladder moves. */
export type ModelHoldHost = {
  serveability: AccountServeability | undefined;
  /** The model a task's turns run on, without the provider its record names. */
  modelOf(taskId: string): string | undefined;
  /** Whether a wake kept under this name was already sent. */
  woken(once: string): boolean;
  /** File one account wake once, its reason on the decision ledger. */
  record(tasks: readonly WakeTask[], wake: TypedWake, reason: string, rule: IdleRule): void;
};

/**
 * The crewmates on one held model of an account that serves its others:
 * the first mate hears the hold once per model, as for an account's cut-off,
 * and its end through the same back wake.
 */
export function modelHeldWakes(
  host: ModelHoldHost,
  accountId: string,
  tasks: readonly WakeTask[],
): void {
  const serveability = host.serveability;
  if (!serveability?.modelHeld && !serveability?.slowDownHeld) return;
  const byModel = new Map<string, WakeTask[]>();
  for (const task of tasks) {
    const model = host.modelOf(task.id);
    if (!model) continue;
    byModel.set(model, [...(byModel.get(model) ?? []), task]);
  }
  for (const [model, onModel] of byModel) {
    const held = modelHoldOf(serveability, accountId, model);
    if (!held) continue;
    const once = cutOffOnce(modelHoldKey(accountId, model), held.since);
    if (host.woken(once)) continue;
    const wake = providerCutOffWake(
      { id: accountId, provider: serveability.providerName(accountId), model },
      {
        class: "no_headroom",
        since: held.since,
        resetsAt: held.resetsAt,
        ...(held.slowDown ? { slowDown: true as const } : {}),
      },
      onModel,
    );
    host.record(
      onModel,
      wake,
      // i18n-exempt: the decision ledger's reason, read by no person
      held.slowDown
        ? `the provider asked its model ${model} to slow down, so its lane holds with its guidance kept until the wait ends; the first mate heard it once for the model.`
        : `its model ${model} needs usage credits that are used up, so its lane holds with its guidance kept; the first mate heard it once for the model.`,
      "provider-cut-off",
    );
  }
}
