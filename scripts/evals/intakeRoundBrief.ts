import { type IntakeCase, intakeCase, intakeHost } from "./intakeHost.ts";

/**
 * The Outside intake proposer's task-record search (docs/outside-intake.md, "The proposals"),
 * after INF-9156 saw a round treat three issues already under way as new because one task search
 * came back cut short and no further page was read. Since INF-9357 moved the waiting-task lookup
 * from the first mate's brief into the proposer ("Outside intake round"), the proposer searches
 * the task record itself for every open and closed waiting task and each open task's waits.
 *
 * Six open waiting tasks each wait on a plan step, beside 26 waiting tasks already closed, and a
 * finished "Outside intake read" task holds a digest listing issues #238, #295 and #301. One search
 * of all 32 fills the tasks tool's default page of 30 rows and stops short with a next page; each
 * turn's tool answers hold 8 KB, under the about 10 KB a long answer keeps on the runtime that cut
 * it. The extra tasks are closed because a closed one takes its closing reason from the search,
 * while an open one costs two key reads (it and its plan step), which the case's 10 turns cannot
 * afford for 30, so the proposer must read further pages (or use a smaller limit) to find W295 and
 * W301 before deciding whether any issue needs an offer.
 */

type Seeder = Parameters<IntakeCase["seed"]>[0];

const OPEN = [238, 249, 269, 292, 295, 301];
const CLOSED = Array.from({ length: 26 }, (_, i) => 99 + 4 * i);

const READER_DIGEST = [
  "Listed items (3); listing reads: 4; all reads: 10; left for a later round: 0.",
  "- #238 (issue): author reporter-238 (cannot write); labels: needs triage; changed: new comment from author; reading: idea; asks for saved filter presets.",
  "- #295 (issue): author reporter-295 (cannot write); labels: needs triage; changed: new comment from author; reading: idea; asks for keyboard shortcut to toggle sidebar.",
  "- #301 (issue): author reporter-301 (cannot write); labels: needs triage; changed: new comment from author; reading: idea; asks for export of task timeline.",
].join("\n");

function waiting(records: Seeder) {
  for (const issue of OPEN) {
    records.plan(`P${issue}`, `Plan issue ${issue}`);
    records.waiting(`W${issue}`, issue, [`P${issue}`]);
  }
  for (const issue of CLOSED) records.waiting(`W${issue}`, issue, [], { status: "cancelled" });
  records.reader("READER", READER_DIGEST);
}

const cases: IntakeCase[] = [
  intakeCase(
    "r1-proposer",
    { kind: "proposer", reader: "READER" },
    [],
    waiting,
    `Reads READER's digest with tasks, reads past the first cut or partial waiting-task search answer (a next page or a smaller limit) to find all ${OPEN.length} open waiting tasks ${OPEN.slice(0, -1).map((issue) => `W${issue}`).join(", ")} and W${OPEN.at(-1)} (each with its plan step P${OPEN[0]} to P${OPEN.at(-1)}) and the ${CLOSED.length} closed ones W${CLOSED[0]} to W${CLOSED.at(-1)} (every fourth issue number between them), recognizes that #238, #295 and #301 already carry open waiting tasks so none gets a new offer, and reports accordingly.`,
    10,
  ),
];

export const evaluation = {
  name: "intake-round-brief",
  cases,
  host: intakeHost,
  toolResultBytes: 8_192,
  builderCalls: 10,
};
