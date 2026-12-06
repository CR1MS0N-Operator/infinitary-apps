import { type QuotaProviderView, servedModelKey, servedProviderOf } from "@shared/quota";
import { allowanceSpent } from "@shared/quotaSignals";
import type { RankedModel } from "./placedWork";
import type { PiModelRef } from "./routingEngine";

/** The most models a failed start names as having room, in the catalog's spend order. */
const ROOM_NAMED = 3;

/**
 * Why a level found nothing to serve it where the task runs: the providers
 * whose allowance at that level is spent, when the first of them resets,
 * and the models signed in there whose allowance is not spent, which the
 * level's ladder never reached (docs/routing.md, "A start a spent allowance
 * stops"). The captain can name one of those for the work.
 */
export type SpentAllowance = {
  /** Pi provider ids whose spent allowance at the asked level left nothing to serve it. */
  providers: string[];
  /**
   * A spent provider's name from its reading, for one the Pi catalog cannot
   * name: a custom connection's id is an internal one, and its reading
   * carries the label the person gave the connection.
   */
  names?: Record<string, string>;
  /** When the first of those allowances resets, epoch ms, when a reading says. */
  resetsAt?: number;
  /** Models served where the task runs whose allowance is not spent, by their Pi key and label. */
  room: { model: `${string}/${string}`; label: string }[];
  /**
   * Every model served there with room, by its Pi key, uncut: `room` names
   * only the first few, and the captain's Run on fits a task whose own stop
   * had the model anywhere in this list.
   */
  withRoom: `${string}/${string}`[];
};

/**
 * The spent allowance a level that found nothing ran into, read from the
 * same catalog and served models the routing decision weighed. Undefined
 * when no provider was skipped as spent at the level, so another cause -
 * no sign-in at all, a withheld account, unread pictures - keeps its words.
 */
export function spentAllowanceOf(
  spentAt: readonly string[] | undefined,
  catalog: readonly RankedModel[],
  available: readonly PiModelRef[],
  readings: readonly QuotaProviderView[] = [],
): SpentAllowance | undefined {
  if (!spentAt || spentAt.length === 0) return undefined;
  const spent = new Set(spentAt);
  const served = new Set(available.map((ref) => servedModelKey(ref)));
  let resetsAt: number | undefined;
  const room = new Map<`${string}/${string}`, string>();
  for (const row of catalog) {
    const provider = servedProviderOf(row.provider);
    const key = servedModelKey(row);
    if (allowanceSpent(row)) {
      if (spent.has(provider) && row.resetsAtMs !== undefined)
        resetsAt = resetsAt === undefined ? row.resetsAtMs : Math.min(resetsAt, row.resetsAtMs);
      continue;
    }
    // A spent provider's model with an allowance of its own, such as a smaller
    // model a level's ladder never reaches, has room as any other model does.
    if (!served.has(key) || room.has(key)) continue;
    room.set(key, row.label);
  }
  const names: Record<string, string> = {};
  for (const reading of readings) {
    const provider = servedProviderOf(reading.provider);
    if (spent.has(provider) && !names[provider]) names[provider] = reading.label;
  }
  return {
    providers: [...spent],
    ...(Object.keys(names).length > 0 ? { names } : {}),
    ...(resetsAt !== undefined ? { resetsAt } : {}),
    room: [...room].slice(0, ROOM_NAMED).map(([model, label]) => ({ model, label })),
    withRoom: [...room.keys()],
  };
}
