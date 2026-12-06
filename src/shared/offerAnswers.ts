import { z } from "zod";

/**
 * The app-raised offers whose "no" is kept in one home record
 * (`SettingsStore`, key `app-offer-declines`; INF-9313 part 2):
 *
 * - `credits`: the crew's run-out card (`creditsOfferCard`), keyed by account
 *   (or `<accountId>@<deviceId>` on a computer that runs work), holding while
 *   the card would offer the same choices.
 * - `claude-switch`: the Claude account switch card (`claudeSwitchCard`),
 *   keyed by the spent account (or `<accountId>@<deviceId>`), holding until
 *   that account's allowance answers again.
 * - `event-screen`: the event screen offer (`eventScreenOfferCard`), keyed by
 *   the automation rule id, holding for that rule while it offers the same choice.
 */
export const OFFER_KINDS = ["credits", "claude-switch", "event-screen"] as const;
export type OfferKind = (typeof OFFER_KINDS)[number];

export const offerDeclineSchema = z.strictObject({
  kind: z.enum(OFFER_KINDS),
  subject: z.string().min(1),
  choices: z.array(z.string().min(1)),
  declinedAt: z.number().finite(),
});
export type OfferDecline = z.infer<typeof offerDeclineSchema>;

export const offerDeclinesSchema = z.array(offerDeclineSchema);

const declineOfferArgSchema = z.strictObject({
  kind: z.enum(OFFER_KINDS),
  subject: z.string().min(1),
  choices: z.array(z.string().min(1)),
});
export type DeclineOfferArg = z.infer<typeof declineOfferArgSchema>;

/** Stable, sorted, deduplicated choice keys for an offer card. */
export function normalizeOfferChoices(choices: readonly string[]): string[] {
  return [...new Set(choices.filter((choice) => choice.length > 0))].sort();
}

/** True when every offered choice was already declined for that subject. */
export function choicesCoveredBy(offered: readonly string[], declined: readonly string[]): boolean {
  const normalized = normalizeOfferChoices(offered);
  if (normalized.length === 0) return false;
  const set = new Set(declined);
  return normalized.every((choice) => set.has(choice));
}

/** Encodes a `decline-offer` host op argument so the card carries its own subject and choices across restarts. */
export function encodeDeclineOffer(input: DeclineOfferArg): string {
  return JSON.stringify({
    kind: input.kind,
    subject: input.subject,
    choices: normalizeOfferChoices(input.choices),
  });
}

/** Parses a `decline-offer` host op argument; returns undefined on malformed input. */
export function parseDeclineOffer(raw: string | undefined): DeclineOfferArg | undefined {
  if (!raw) return undefined;
  try {
    const parsed = declineOfferArgSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return undefined;
    return {
      kind: parsed.data.kind,
      subject: parsed.data.subject,
      choices: normalizeOfferChoices(parsed.data.choices),
    };
  } catch {
    return undefined;
  }
}
