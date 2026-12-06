import { z } from "zod";
import { quotaWindowViewSchema } from "./quota";

/**
 * An allowance reader (docs/quota.md, "An allowance reader"): a command the
 * person approves in Settings for an account Infinitary cannot measure on
 * its own - today Claude Code access a hub or gateway sets - which asks
 * that hub how much allowance is left and prints one reading as JSON:
 *
 *   {"windows":[{"id":"seven_day","left_percent":62,
 *     "resets_at":"2026-12-07T17:00:00Z","window_seconds":604800}],
 *    "plan":"optional"}
 *
 * Only the person's Save in Settings sets one; no project file, model
 * reply or Claude settings file does.
 */

/** The longest a reader may run before its process group is stopped. */
export const ALLOWANCE_READER_TIME_LIMIT_MS = 60_000;

/** The most a reader may print; past it the run is stopped and reads as unreadable. */
export const ALLOWANCE_READER_OUTPUT_LIMIT = 16 * 1024;

/** The longest command text Settings takes. */
export const ALLOWANCE_READER_COMMAND_MAX = 4096;

/**
 * Why a reader gave no reading, as the row's reason (`ProviderOutcome.reason`):
 * - `reader_failed` it could not start or exited with an error,
 * - `reader_timeout` it ran past `ALLOWANCE_READER_TIME_LIMIT_MS`,
 * - `reader_unreadable` it printed something that is not a reading, or too much,
 * - `reader_empty` it printed a reading with no window: not measured, never zero.
 */
export const ALLOWANCE_READER_FAILURES = [
  "reader_failed",
  "reader_timeout",
  "reader_unreadable",
] as const;
export type AllowanceReaderFailure = (typeof ALLOWANCE_READER_FAILURES)[number];
export const ALLOWANCE_READER_EMPTY = "reader_empty";

export function isAllowanceReaderReason(reason: string | undefined): boolean {
  return (
    reason === ALLOWANCE_READER_EMPTY ||
    (ALLOWANCE_READER_FAILURES as readonly string[]).includes(reason ?? "")
  );
}

/** A command as Settings sends it: trimmed, one string, no NUL. */
export const allowanceReaderCommandSchema = z
  .string()
  .trim()
  .min(1)
  .max(ALLOWANCE_READER_COMMAND_MAX)
  .refine((command) => !command.includes("\0"));

/** What Check now answers: the windows read, or why there are none. */
export const allowanceReaderCheckSchema = z.union([
  z.object({
    ok: z.literal(true),
    windows: z.array(quotaWindowViewSchema),
    plan: z.string().optional(),
  }),
  z.object({ ok: z.literal(false), reason: z.enum(ALLOWANCE_READER_FAILURES) }),
]);
export type AllowanceReaderCheck = z.infer<typeof allowanceReaderCheckSchema>;

/**
 * The first mate's offer to have a crewmate write an account's reader
 * (docs/quota.md, "Offering a reader"), kept at the home by account id:
 * `offered` while its card is up, `started` once the person chose Start,
 * `declined` once they chose Not now. The first mate reads it on its
 * allowance line and offers again only when asked.
 */
export const ALLOWANCE_READER_OFFER_STATES = ["offered", "started", "declined"] as const;
export const allowanceReaderOfferStateSchema = z.enum(ALLOWANCE_READER_OFFER_STATES);
export type AllowanceReaderOfferState = z.infer<typeof allowanceReaderOfferStateSchema>;
export const allowanceReaderOfferSchema = z.object({
  state: allowanceReaderOfferStateSchema,
  at: z.number(),
});
export type AllowanceReaderOffer = z.infer<typeof allowanceReaderOfferSchema>;
export const allowanceReaderOffersSchema = z.record(z.string(), allowanceReaderOfferSchema);
export type AllowanceReaderOffers = z.infer<typeof allowanceReaderOffersSchema>;

/**
 * The Intelligence item that opens an account's reader sheet, as the first
 * mate's show-settings and a card's open effect name it: `reader:<account id>`.
 */
export const READER_ITEM_PREFIX = "reader:";

export function readerSheetItem(accountId: string): string {
  return `${READER_ITEM_PREFIX}${accountId}`;
}

/** The account an Intelligence item opens the reader sheet of, or nothing. */
export function readerSheetAccount(item: string | undefined): string | undefined {
  if (!item?.startsWith(READER_ITEM_PREFIX)) return undefined;
  const id = item.slice(READER_ITEM_PREFIX.length).trim();
  return id || undefined;
}
