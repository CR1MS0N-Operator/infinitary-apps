import { z } from "zod";
import { formatUsd as formatMoney, formatNumber } from "./i18n/format.ts";

/**
 * The per-task cost limit (docs/usage.md, "The cost limit"; INF-3112's
 * plan): an amount in estimated US dollars, the same estimate Settings →
 * Usage shows, past which a task asks the captain before it spends more.
 * It counts the task and everything under it, its parts and its review
 * included. The first explicit answer wins, read live: the task itself, the nearest
 * task above it, its project, then the app.
 */

/**
 * The app's limit until the captain changes it: the captain's choice on
 * INF-3112's plan, drawn from the captain's own ledger (about 22 asks a
 * week at their volume, 29% of task spend past it).
 */
export const COST_LIMIT_DEFAULT_USD = 50;

/**
 * Default per-task token ceiling alongside the USD limit, so unpriced custom,
 * subscription or local models cannot bypass task-cost-limit.
 */
export const COST_LIMIT_DEFAULT_TOKENS = 25_000_000;

/**
 * A limit at one place: an estimated dollar ceiling with an optional token
 * ceiling beside it, or no limit at all. The token ceiling is optional rather
 * than a member of its own so every surface that reads a limit still finds a
 * dollar amount.
 */
export const costLimitSchema = z.union([
  z.strictObject({
    usd: z.number().positive().finite(),
    tokens: z.number().int().positive().finite().optional(),
  }),
  z.strictObject({ none: z.literal(true) }),
]);
export type CostLimit = z.infer<typeof costLimitSchema>;

/** Where the limit a task follows was set. */
export type CostLimitSource = "task" | "project" | "app";

export const DEFAULT_COST_LIMIT: CostLimit = { usd: COST_LIMIT_DEFAULT_USD };

export function effectiveCostLimit(levels: {
  task?: CostLimit | null | undefined;
  project?: CostLimit | null | undefined;
  app: CostLimit;
}): { limit: CostLimit; source: CostLimitSource } {
  if (levels.task) return { limit: levels.task, source: "task" };
  if (levels.project) return { limit: levels.project, source: "project" };
  return { limit: levels.app, source: "app" };
}

export function limitUsd(limit: CostLimit): number | null {
  return "usd" in limit ? limit.usd : null;
}

/**
 * Effective token ceiling for a limit: null only for `{ none: true }`; any active
 * limit carries either its explicit `tokens` cap or `COST_LIMIT_DEFAULT_TOKENS`.
 */
export function limitTokens(limit: CostLimit): number | null {
  if ("none" in limit) return null;
  return limit.tokens ?? COST_LIMIT_DEFAULT_TOKENS;
}

/**
 * A token count as a card says it: compact millions or thousands with up to one
 * decimal place when non-integer ("25M", "25.4M", "500K").
 */
export function formatTokens(tokens: number): string {
  const rounded = Math.max(0, Math.round(tokens));
  // Round first, then pick the unit, so 999,960 reads "1M", never "1,000K".
  const millions = Math.round((rounded / 1_000_000) * 10) / 10;
  if (millions >= 1) return `${formatNumber(millions)}M`;
  const thousands = Math.round((rounded / 1_000) * 10) / 10;
  if (thousands >= 1) return `${formatNumber(thousands)}K`;
  return formatNumber(rounded);
}

/**
 * A dollar amount as a card says it: whole dollars when it is one, cents
 * otherwise ("$50", "$51.37").
 */
export function formatUsd(usd: number): string {
  return formatMoney(Math.round(usd * 100) / 100);
}

/**
 * The limit Allow more sets: the limit raised by `step`, as many times as
 * it takes to sit above what the task has already spent, so the task can
 * spend at least `step` more before it asks again and the amount stays a
 * round multiple the captain recognises ($50 → $100 → $150).
 */
export function raisedLimit(limit: number, step: number, spent: number): number {
  let next = limit + step;
  while (next <= spent) next += step;
  return next;
}

/** A token count as a card says it: "25M tokens". */
export function tokenWords(tokens: number): string {
  return `${formatTokens(tokens)}` + " tokens";
}

/** A token count as an adjective: "25M-token", as in "its 25M-token limit". */
export function tokenNoun(tokens: number): string {
  return `${formatTokens(tokens)}-token`;
}

/**
 * What a limit is called where a person reads it: the dollars, the tokens, or
 * both when the limit carries both, so one wording serves either ceiling.
 */
export function limitWords(limit: CostLimit): string {
  if ("none" in limit) return "";
  const ceiling = limitTokens(limit);
  const words = ceiling === null ? "" : tokenWords(ceiling);
  return words ? `${formatUsd(limit.usd)} · ${words}` : formatUsd(limit.usd);
}

/**
 * The hold's title. It names the dimension that stopped the task so an
 * unpriced task's card never reads "$0.00".
 */
export function costHoldTitle(handle: string, limit: number | string): string {
  const value = typeof limit === "number" ? formatUsd(limit) : limit;
  return `${handle} passed its ${value} limit`;
}

/** How far back the app's row counts the tasks its limit would have asked about. */
export const RECENT_COST_DAYS = 30;

/**
 * The app's own limit as Settings → Intelligence shows it, with the live
 * fact beside it: of the task families that spent anything in the last
 * `days`, how many spent past the limit and so would have asked.
 */
export const appCostLimitViewSchema = z.object({
  limit: costLimitSchema,
  recent: z.object({
    asked: z.number().int().nonnegative(),
    tasks: z.number().int().nonnegative(),
    days: z.number().int().positive(),
  }),
});
export type AppCostLimitView = z.infer<typeof appCostLimitViewSchema>;

/** A task record's live family spend and the effective limit it follows. */
export const taskCostViewSchema = z.object({
  usd: z.number().nonnegative(),
  unpriced: z.number().int().nonnegative(),
  limit: costLimitSchema,
  source: z.enum(["task", "project", "app"]),
});
export type TaskCostView = z.infer<typeof taskCostViewSchema>;

/** The record states what its estimate counts, never presenting unpriced work as free. */
export function taskCostWords(cost: TaskCostView): { amount: string; detail: string } {
  const words = limitWords(cost.limit);
  return {
    amount: `${formatUsd(cost.usd)}${words ? ` of ${words}` : " · No limit"}`,
    detail: `Estimated · Includes all parts · ${cost.source === "app" ? "App" : cost.source === "project" ? "Project" : "Task"} limit${cost.unpriced ? ` · ${cost.unpriced} unpriced ${cost.unpriced === 1 ? "response" : "responses"}` : ""}`,
  };
}

/** The project-settings trail names the cost choice that actually changed. */
export function projectCostChange(
  before: CostLimit | null | undefined,
  after: CostLimit | null | undefined,
): string[] {
  if (JSON.stringify(before ?? null) === JSON.stringify(after ?? null)) return [];
  const label = !after ? "follows the app" : after && limitWords(after) ? limitWords(after) : "off";
  return [`cost limit ${label}`];
}
