import { z } from "zod";

/**
 * The wake tiers of ambient automation (docs/automation.md, "Wake tiers"):
 * every handled automation run's outcome is sorted into one of three tiers -
 * act silently, batch into the digest, or interrupt now - by a decision
 * model calibrated on the captain's corrections. Shared so the store, the
 * decision module and the window's reading speak the same words.
 */
export const WAKE_TIERS = ["silent", "digest", "interrupt"] as const;
export const wakeTierSchema = z.enum(WAKE_TIERS);
export type WakeTier = z.infer<typeof wakeTierSchema>;

/**
 * Where a run's tier came from: the decision model's answer, or the quiet
 * default when the use is off or its answer failed or abstained - never an
 * interrupt, since nothing judged the outcome news.
 */
export const WAKE_TIER_SOURCES = ["model", "default"] as const;
export type WakeTierSource = (typeof WAKE_TIER_SOURCES)[number];

/** The host operations the wake-tier cards carry (src/shared/hostOps.ts). */
export const WAKE_QUIETER_OP = "wake-quieter";
export const WAKE_SILENCE_RULE_OP = "wake-silence-rule";
export const WAKE_DIGEST_ANSWER_OP = "wake-digest-answer";

/** The digest card's one stable id; each flush revises it in place. */
export const WAKE_DIGEST_CARD_ID = "wake-digest";
/** The checkbox field whose ticked values are run numbers that should have interrupted. */
export const WAKE_DIGEST_LOUDER_FIELD = "louder";
/** A interrupt card's id, by the run it surfaces. */
export const wakeInterruptCardId = (runId: number): string => `wake-interrupt-${runId}`;
