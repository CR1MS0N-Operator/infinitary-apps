import { offeringKey } from "@shared/modelSlots";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";

/**
 * The account a move to `model` binds, on this Mac or on the computer
 * `there` names, the write that records
 * the pick, which the move makes in its own transaction, and the mark that
 * the account was selected, made once that transaction committed.
 */
export async function moveAccount(
  accounts: CrewSupervisorOptions["accounts"],
  taskId: string,
  model: { provider: string; id: string },
  failed?: ReadonlySet<string>,
  there: string | null = null,
): Promise<{ accountId?: string; record(): void; selected(): void }> {
  const none = () => {};
  if (!accounts) return { record: none, selected: none };
  // An account that already failed to open this model is passed over (provider/id@account).
  const prefix = `${offeringKey(model)}@`;
  const passing = [...(failed ?? [])]
    .filter((pair) => pair.startsWith(prefix))
    .map((pair) => pair.slice(prefix.length));
  const only = { model: model.id };
  const crew = { ...only, ...(passing.length > 0 ? { passing } : {}) };
  if (accounts.pickForSpawn) return accounts.pickForSpawn(taskId, model.provider, crew, there);
  const accountId = await accounts.selectForSpawn(taskId, model.provider, only, there);
  return { ...(accountId ? { accountId } : {}), record: none, selected: none };
}
