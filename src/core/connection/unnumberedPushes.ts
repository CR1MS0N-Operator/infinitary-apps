import type { Client } from "./connectionState";
import type { Unnumbered } from "./viewHello";

/** The push the computers' readings ride (`COMPUTER_READINGS_LIVE`). */
const READINGS_CHANNEL = "inf:computers:resources";

/**
 * The push the System stats readings ride (`computer-system-stats`): a view
 * whose hello does not list the change is sent none, because a numbered copy
 * of every five-second round would push its cursor through the journal.
 */
const SYSTEM_STATS_CHANNEL = "inf:computers:system-stats";

/**
 * The push a card's draft rides (`CARD_DRAFTS_CHANGE`): a window reads every
 * draft again at each welcome, so a change it missed while dropped is never
 * replayed, and a stream of picks and words never pushes a dropped view's
 * place out of the journal.
 */
const DRAFTS_CHANNEL = "inf:cards:draft";

/**
 * Which unnumbered push a client reads on this channel, or null when it reads
 * the channel only numbered, or not at all. The channel names and the field
 * each rides live here so `connection.ts` stays within its size line.
 */
export function unnumberedPush(channel: string): ((target: Client) => Unnumbered) | null {
  if (channel === READINGS_CHANNEL) return (target) => target.readings;
  if (channel === SYSTEM_STATS_CHANNEL) return (target) => target.systemStats;
  if (channel === DRAFTS_CHANNEL) return (target) => target.drafts;
  return null;
}
