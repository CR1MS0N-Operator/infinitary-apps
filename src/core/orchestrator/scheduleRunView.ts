import type { InboxRow } from "../storage/inboxStore";
import type { RecordedRun } from "../storage/scheduleStore";

/** A run as the history shows it: where its delivery stands now. */
export type RunView = RecordedRun & {
  state: "waiting" | "retrying" | "handled" | "cancelled" | "screened" | "sent";
  /** How the outcome was sorted (docs/automation.md, "Wake tiers"); absent before the tiers or before the sort. */
  wakeTier?: "silent" | "digest" | "interrupt";
};

export function runView(
  run: RecordedRun,
  inbox?: {
    get(id: number): Pick<InboxRow, "deliveredAt" | "attempts" | "failures" | "cuts"> | undefined;
  },
): RunView {
  if (run.delivery === null) return { ...run, state: "sent" };
  if (run.delivery !== "waiting") return { ...run, state: run.delivery };
  const row = inbox && run.inboxId !== null ? inbox.get(run.inboxId) : undefined;
  const retrying =
    row !== undefined &&
    (row.failures > 0 || row.cuts > 0 || (row.deliveredAt === null && row.attempts > 0));
  return { ...run, state: retrying ? "retrying" : "waiting" };
}
