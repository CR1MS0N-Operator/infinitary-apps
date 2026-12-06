/**
 * The wake a runbook asks for by naming it in its manifest's `wakes`
 * (docs/runbooks.md, "Built-ins"; docs/fleet-learns.md): every closed task
 * is mined into durable knowledge, so each task makes the fleet smarter.
 * The host never names the runbook that asks; a personal copy keeps the wake.
 */
export const FLEET_LEARNS_WAKE = "fleet-learns";

/** The title prefix of a mining task the host files, so one is never mined itself. */
// i18n-exempt: a host-written task title is record content in the project's English, like an after-merge step's "Continue: "
export const FLEET_MINING_TITLE_PREFIX = "Mine what ";

/** How long after a close its mining may start: late enough that a quick
 * repair or discard of the close settles first. */
export const FLEET_MINING_DELAY_MS = 30 * 60 * 1000;

/** The most mining tasks one sweep files. */
export const FLEET_MINING_SWEEP_CAP = 2;

/** The most mining tasks filed in one day, so a burst of closes stays cheap. */
export const FLEET_MINING_DAILY_CAP = 10;

/**
 * How many times one close is filed for mining. A mining task that closes
 * without mining returns its closes for another attempt; past this many the
 * close stays in the ledger, unmined and visible, rather than being filed
 * again for as long as the failure lasts.
 */
export const FLEET_MINING_FILINGS_CAP = 3;
