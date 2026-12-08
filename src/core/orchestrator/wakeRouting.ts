import type { Card, CardAnswer } from "@shared/cards";
import * as m from "@shared/i18n/messages.generated";
import {
  cardWordsMark,
  englishOf,
  type SaidPart,
  said,
  saidMark,
  saidPart,
} from "@shared/i18n/said";
import { cutText } from "@shared/textCut";
import {
  WAKE_DIGEST_ANSWER_OP,
  WAKE_DIGEST_CARD_ID,
  WAKE_DIGEST_LOUDER_FIELD,
  WAKE_QUIETER_OP,
  WAKE_SILENCE_RULE_OP,
  wakeInterruptCardId,
} from "@shared/wakeTiers";
import type { DecisionModels } from "../decisions/decisionModel";
import { type WakeTierModels, wakeTier } from "../decisions/wakeTier";
import type { RecordedRun, ScheduleRecord } from "../storage/scheduleStore";
import type { WakeOutcome, WakeTierStore } from "../storage/wakeTierStore";
import { escapeCardText } from "./cardText";

/**
 * Ambient automation's wake routing (docs/automation.md, "Wake tiers"):
 * every handled run's outcome is sorted into act-silently, the digest or
 * interrupt-now by the wake-tier decision, calibrated on the captain's
 * corrections. One service owns the sort, the surfacing and the
 * corrections the cards record. Nothing here throws at the scheduler: a
 * failure leaves the outcome on the quiet default, and the run keeps its
 * tier row either way.
 */

const OUTCOME_CARD_CHARS = 600;
const OUTCOME_DIGEST_CHARS = 240;
/**
 * The interrupt card's "never from this automation" correction, which the
 * rule's next question carries. Exported so the journey that reads it uses
 * these words rather than a copy.
 */
// i18n-exempt: served to the decision model, which reads English
export const WAKE_SILENCE_CORRECTION =
  "Never interrupt me from this automation; its outcomes wait for the digest at most.";
/** The digest goes out once a day, at this local hour. */
export const DIGEST_FLUSH_HOUR = 7;
const DIGEST_ROWS_MAX = 12;

export type WakeRoutingOptions = {
  models: Pick<DecisionModels, "decide" | "allowsUse">;
  store: WakeTierStore;
  cards: {
    raiseHostCard: (card: Omit<Card, "author" | "priority" | "status" | "createdAt">) => unknown;
  };
  now: () => number;
  /** A rule's display name by id, for the digest's rows; absent reads a generic one. */
  ruleName?: (scheduleId: string) => string | undefined;
};

/** The start of the local day `at` falls in. */
function dayStart(at: number): number {
  const day = new Date(at);
  day.setHours(0, 0, 0, 0);
  return day.getTime();
}

/** The most recent local flush time strictly after which nothing is due yet. */
function lastFlushTime(now: number): number {
  const todayFlush = dayStart(now) + DIGEST_FLUSH_HOUR * 60 * 60 * 1000;
  return now >= todayFlush ? todayFlush : todayFlush - 24 * 60 * 60 * 1000;
}

/** A rule's name as a card fill: its own words, or the app's when it has none. */
function nameFill(ruleName: string | undefined): string | SaidPart {
  return ruleName ?? saidPart("wakeFallbackRuleName");
}

/** A rule's name as the plain words a question reads. */
function nameText(ruleName: string | undefined): string {
  return ruleName ?? englishOf(said("wakeFallbackRuleName"));
}

/** A rule's name inside a body: its own words escaped, or the app's own marked where it is worded. */
function nameMark(ruleName: string | undefined): string {
  return ruleName ? escapeCardText(cutText(ruleName, 60)) : saidMark(said("wakeFallbackRuleName"));
}

function interruptCard(input: {
  run: RecordedRun;
  ruleName: string | undefined;
  found: string;
}): Omit<Card, "author" | "priority" | "status" | "createdAt"> {
  const title = said("wakeInterruptTitle", { rule: nameFill(input.ruleName) });
  const gotIt = said("wakeInterruptGotIt");
  const quieter = said("wakeInterruptQuieter");
  const silence = said("wakeInterruptSilence");
  return {
    id: wakeInterruptCardId(input.run.id),
    title: englishOf(title),
    meta: m.cardRunMeta(),
    body: [
      `<p>${saidMark(said("wakeInterruptFound", { rule: nameFill(input.ruleName) }))}</p>`,
      `<p>${escapeCardText(cutText(input.found, OUTCOME_CARD_CHARS))}</p>`,
      `<details><summary>${saidMark(said("wakeInterruptDetails"))}</summary>`,
      `<p>${saidMark(said("wakeInterruptDetailsBody"))}</p>`,
      "</details>",
      cardWordsMark([title, gotIt, quieter, silence]),
    ].join(""),
    actions: [
      { id: "got-it", label: englishOf(gotIt), variant: "primary", default: true },
      {
        id: "quieter",
        label: englishOf(quieter),
        variant: "secondary",
        effect: { kind: "host", op: WAKE_QUIETER_OP, arg: String(input.run.id) },
      },
      {
        id: "silence",
        label: englishOf(silence),
        variant: "ghost",
        effect: { kind: "host", op: WAKE_SILENCE_RULE_OP, arg: input.run.scheduleId },
      },
    ],
  };
}

function digestCard(input: {
  items: { runId: number; ruleName: string | undefined; found: string }[];
}): Omit<Card, "author" | "priority" | "status" | "createdAt"> {
  const rows = input.items.slice(0, DIGEST_ROWS_MAX);
  const rest = input.items.length - rows.length;
  const title = said("wakeDigestTitle");
  const gotIt = said("wakeDigestGotIt");
  const body = [
    `<p>${saidMark(said("wakeDigestIntro", { count: input.items.length }))}</p>`,
    ...rows.map(
      (item) =>
        `<p><strong>${nameMark(item.ruleName)}</strong> — ${escapeCardText(cutText(item.found, OUTCOME_DIGEST_CHARS))}</p>`,
    ),
    ...(rest > 0 ? [`<p>${saidMark(said("wakeDigestMoreRows", { count: rest }))}</p>`] : []),
    "<fieldset>",
    `<legend>${saidMark(said("wakeDigestLouderLegend"))}</legend>`,
    ...rows.map(
      (item, index) =>
        `<label><input type="checkbox" name="${WAKE_DIGEST_LOUDER_FIELD}" value="${item.runId}"> ${rowLabel(index, item.ruleName)}</label>`,
    ),
    `<label><input type="checkbox" name="${WAKE_DIGEST_LOUDER_FIELD}" value="" data-inf-write-in> ${saidMark(said("wakeDigestLouderOther"))}</label>`,
    "</fieldset>",
    cardWordsMark([title, gotIt]),
  ].join("");
  return {
    id: WAKE_DIGEST_CARD_ID,
    title: englishOf(title),
    meta: m.cardRunMeta(),
    body,
    actions: [
      {
        id: "got-it",
        label: englishOf(gotIt),
        variant: "primary",
        default: true,
        effect: { kind: "host", op: WAKE_DIGEST_ANSWER_OP, arg: "done" },
      },
    ],
  };
}

/** A row's label beside its checkbox, drawn at raise time: "Row 2, Weekly audit". */
function rowLabel(index: number, ruleName: string | undefined): string {
  return saidMark(said("wakeDigestRow", { row: String(index + 1), rule: nameFill(ruleName) }));
}

export class WakeRouting {
  constructor(private readonly options: WakeRoutingOptions) {}

  /**
   * A run's delivery was handled (docs/automation.md, "Deliveries"): sort
   * its outcome. Runs that ended without closing words act silently by
   * construction - there is nothing to tell - and never reach the model.
   */
  settled(run: RecordedRun, record: ScheduleRecord | undefined, found: string | undefined): void {
    if (!record) return;
    const outcome = found?.trim();
    const at = this.options.now();
    if (!outcome) {
      this.options.store.record({
        runId: run.id,
        scheduleId: run.scheduleId,
        at,
        tier: "silent",
        source: "default",
        reason: "no-finding",
        found: "",
      });
      this.options.store.trimSettled(run.scheduleId);
      return;
    }
    // The quiet row lands before the question, so a quit while the decision
    // answers keeps the outcome in the digest instead of losing it, and a
    // second settle of the same run changes nothing at all.
    const first = this.options.store.recordPending({
      runId: run.id,
      scheduleId: run.scheduleId,
      at,
      found: outcome,
    });
    this.options.store.trimSettled(run.scheduleId);
    if (!first) return;
    const ruleName = record.name?.trim() || cutText(record.prompt, 80) || undefined;
    void this.sort(run, record, outcome, ruleName).catch(() => {});
  }

  /**
   * Boot: a run that settled in the moments before a quit can lack its tier
   * row (`WakeTierStore.unsortedRuns`). Each such outcome takes the quiet
   * default - the digest when it had words, silent when it had none - so a
   * restart keeps every outcome and never interrupts hours after its news
   * broke (docs/automation.md, "Wake tiers").
   */
  recover(scheduleIds: readonly string[]): void {
    for (const scheduleId of scheduleIds) {
      for (const run of this.options.store.unsortedRuns(scheduleId)) {
        const found = run.found.trim();
        this.options.store.record({
          runId: run.runId,
          scheduleId,
          at: this.options.now(),
          tier: found ? "digest" : "silent",
          source: "default",
          reason: found ? "recovered" : "no-finding",
          found,
        });
      }
    }
  }

  private async sort(
    run: RecordedRun,
    record: ScheduleRecord,
    outcome: string,
    ruleName: string | undefined,
  ): Promise<void> {
    const corrections = this.options.store
      .correctionsOf(run.scheduleId)
      .map((correction) => correction.text);
    const answer = await wakeTier(
      this.options.models as WakeTierModels,
      {
        ruleName: nameText(ruleName),
        rulePrompt: record.prompt,
        outcome,
        filedWork: run.tasks.length + run.cards.length,
        corrections,
      },
      new AbortController().signal,
    );
    // A restart or a duplicate settle never surfaces the same outcome twice.
    if (!this.options.store.upgrade(run.id, answer)) return;
    if (answer.tier === "interrupt") {
      this.options.cards.raiseHostCard(interruptCard({ run, ruleName, found: outcome }));
    }
  }

  /**
   * The minute tick: flush the digest once its local hour passed and
   * outcomes wait. An item is due at the first flush time after it
   * arrived; only due items join the card, the rest keep waiting. A flush
   * while the digest still stands revises it to the new batch.
   */
  tick(now: number): void {
    const items = this.options.store.awaitingDigest();
    if (items.length === 0) return;
    const due = items.filter((item) => lastFlushTime(now) > item.at);
    if (due.length === 0) return;
    this.options.cards.raiseHostCard(
      digestCard({
        items: due.map((item) => ({
          runId: item.runId,
          ruleName: this.ruleNameOf(item.scheduleId),
          found: item.found,
        })),
      }),
    );
    this.options.store.markDigested(
      due.map((item) => item.runId),
      this.options.now(),
    );
  }

  private ruleNameOf(scheduleId: string): string | undefined {
    return this.options.ruleName?.(scheduleId);
  }

  /** A run's tier as recorded, for the rule's history. */
  tierOf(runId: number): WakeOutcome | undefined {
    return this.options.store.ofRun(runId);
  }

  /** A rule's rows go with it (docs/automation.md, "Wake tiers"). */
  dropRule(scheduleId: string): void {
    this.options.store.dropRule(scheduleId);
  }

  /** The interrupt card's "can wait": this outcome's kind goes quieter. */
  quieter(arg: string | undefined): void {
    const runId = Number(arg);
    const outcome = Number.isSafeInteger(runId) ? this.options.store.ofRun(runId) : undefined;
    if (!outcome) return;
    this.options.store.correct({
      scheduleId: outcome.scheduleId,
      runId,
      at: this.options.now(),
      tier: outcome.tier,
      correction: "quieter",
      // i18n-exempt: served to the decision model, which reads English
      text: `Outcomes like this one can wait for the digest instead of interrupting: ${cutText(outcome.found, 200)}`,
    });
  }

  /** The interrupt card's "never from this automation": every outcome quiets. */
  silenceRule(arg: string | undefined): void {
    if (!arg) return;
    this.options.store.correct({
      scheduleId: arg,
      runId: null,
      at: this.options.now(),
      tier: "interrupt",
      correction: "quieter",
      text: WAKE_SILENCE_CORRECTION,
    });
  }

  /**
   * The digest's click: each ticked run should have interrupted, one
   * louder correction per row; the words written under Something else are
   * the captain's own correction about the batch, recorded for each rule
   * it carried. Unticked rows teach nothing - skipping the ticks is the
   * ordinary read, not a verdict the rows were right.
   */
  digestAnswer(answers: readonly CardAnswer[] | undefined): void {
    const louder = answers?.find((answer) => answer.name === WAKE_DIGEST_LOUDER_FIELD);
    for (const value of louder?.values ?? []) {
      const runId = Number(value);
      const outcome = Number.isSafeInteger(runId) ? this.options.store.ofRun(runId) : undefined;
      if (!outcome) continue;
      this.options.store.correct({
        scheduleId: outcome.scheduleId,
        runId,
        at: this.options.now(),
        tier: outcome.tier,
        correction: "louder",
        // i18n-exempt: served to the decision model, which reads English
        text: `Outcomes like this one should interrupt me, not wait for the digest: ${cutText(outcome.found, 200)}`,
      });
    }
    const written = louder?.written?.trim();
    if (!written) return;
    for (const scheduleId of this.options.store.lastFlushRules()) {
      this.options.store.correct({
        scheduleId,
        runId: null,
        at: this.options.now(),
        tier: "digest",
        correction: "louder",
        // i18n-exempt: served to the decision model, which reads English
        text: `How my automation outcomes should reach me, in my own words: ${cutText(written, 200)}`,
      });
    }
  }
}
