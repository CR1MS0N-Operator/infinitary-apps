import {
  choicesCoveredBy,
  normalizeOfferChoices,
  type OfferDecline,
  type OfferKind,
  parseDeclineOffer,
} from "@shared/offerAnswers";
import type { SettingsStore } from "../storage/settingsStore";

export type OfferAnswersStore = Pick<SettingsStore, "getOfferDeclines" | "setOfferDeclines">;

/**
 * One home record of declined app-raised offers, written only through
 * `SettingsStore` (INF-9313 part 2): a no lasts across restarts for the same
 * subject and choices; a new subject or a new choice asks again.
 */
export class OfferAnswers {
  constructor(
    private readonly store: OfferAnswersStore,
    private readonly now: () => number = Date.now,
  ) {}

  /** True when every choice this offer would show was already declined for this subject. */
  isDeclined(kind: OfferKind, subject: string, choices: readonly string[]): boolean {
    const entry = this.store
      .getOfferDeclines()
      .find((item) => item.kind === kind && item.subject === subject);
    return entry ? choicesCoveredBy(choices, entry.choices) : false;
  }

  /** Records a no for `(kind, subject)`, merging with any earlier declined choices for that subject. */
  record(kind: OfferKind, subject: string, choices: readonly string[]): void {
    const normalized = normalizeOfferChoices(choices);
    if (!subject || normalized.length === 0) return;
    const current = this.store.getOfferDeclines();
    const index = current.findIndex((item) => item.kind === kind && item.subject === subject);
    const existing = index >= 0 ? current[index] : undefined;
    const merged = existing
      ? normalizeOfferChoices([...existing.choices, ...normalized])
      : normalized;
    const next: OfferDecline = {
      kind,
      subject,
      choices: merged,
      declinedAt: this.now(),
    };
    const updated =
      index >= 0 ? current.map((item, idx) => (idx === index ? next : item)) : [...current, next];
    this.store.setOfferDeclines(updated);
  }

  /** Records a no from a `decline-offer` host op argument. */
  recordFromArg(raw: string | undefined): boolean {
    const parsed = parseDeclineOffer(raw);
    if (!parsed || parsed.choices.length === 0) return false;
    this.record(parsed.kind, parsed.subject, parsed.choices);
    return true;
  }

  /** Clears a recorded no for `(kind, subject)`, such as when a Claude account's allowance answers again. */
  clear(kind: OfferKind, subject: string): boolean {
    const current = this.store.getOfferDeclines();
    const filtered = current.filter((item) => !(item.kind === kind && item.subject === subject));
    if (filtered.length === current.length) return false;
    this.store.setOfferDeclines(filtered);
    return true;
  }

  list(): OfferDecline[] {
    return this.store.getOfferDeclines();
  }
}
