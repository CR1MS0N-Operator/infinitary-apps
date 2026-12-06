import {
  AUTOMATIC_SUMMARY_TOKENS,
  FIRSTMATE_AUTOMATIC_SUMMARY_TOKENS,
  type SummaryPoint,
} from "@shared/summaryPoint";
import type { SessionCompaction, SessionSpec } from "./session";

/** Captain’s INF-447 ruling: the app's own summary point, which Settings → Intelligence can change (INF-6693). */
export const SESSION_COMPACTION_TOKENS = AUTOMATIC_SUMMARY_TOKENS;

/** Tighter automatic summary point for the first mate's rolling seat. */
export const FIRSTMATE_AUTOMATIC_COMPACTION_TOKENS = FIRSTMATE_AUTOMATIC_SUMMARY_TOKENS;

/** Recent tokens Pi keeps when compacting the first mate under Automatic. */
export const FIRSTMATE_COMPACTION_KEEP_RECENT_TOKENS = 12_000;

/**
 * The automatic summary rule crewmate conversations carry (INF-6693):
 * summarize at `SESSION_COMPACTION_TOKENS`, or before a request would cross
 * the model's first usable price step, where every input token costs more,
 * when that comes sooner. Claude sessions take the same point through the
 * client's own window (`claudeCompactionSettings`).
 */
export const SESSION_COMPACTION = {
  maxContextTokens: SESSION_COMPACTION_TOKENS,
  belowPriceStep: true,
} as const satisfies SessionCompaction;

/**
 * The first mate's automatic summary rule: summarize at 100,000 tokens (or
 * before a lower price step) and keep 12,000 recent tokens on Pi. Crewmates
 * stay on `SESSION_COMPACTION` (300,000 tokens).
 */
export const FIRSTMATE_AUTOMATIC_COMPACTION = {
  maxContextTokens: FIRSTMATE_AUTOMATIC_COMPACTION_TOKENS,
  belowPriceStep: true,
  keepRecentTokens: FIRSTMATE_COMPACTION_KEEP_RECENT_TOKENS,
} as const satisfies SessionCompaction;

/**
 * The rule for the person's Settings choice: Automatic uses the role's own
 * ceiling (100,000 for the first mate, 300,000 for crewmates); a number is a
 * ceiling that wins over price steps (the captain's answer on INF-6693's
 * plan); each model's limit states nothing, so Pi's trigger and the Claude
 * client's own window apply.
 */
export function summaryCompaction(
  point: SummaryPoint,
  role: "crewmate" | "firstmate" = "crewmate",
): SessionCompaction {
  if (point === "automatic") {
    return role === "firstmate" ? FIRSTMATE_AUTOMATIC_COMPACTION : SESSION_COMPACTION;
  }
  if (point === "model") return {};
  return { maxContextTokens: point };
}

/**
 * The rule a spec carries now: a live one is read at each Pi prompt and when
 * a Claude session attaches, so a changed setting reaches a conversation
 * already open.
 */
export function compactionNow(
  compaction: SessionSpec["compaction"],
): SessionCompaction | undefined {
  return typeof compaction === "function" ? compaction() : compaction;
}
