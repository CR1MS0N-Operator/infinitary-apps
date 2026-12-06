/** The lanes of main's full check and of every journey, each by one id
 * (docs/testing.md, "The swept batch").
 *
 * A lane is a job, or a set of jobs that together check one thing, that a
 * merge batch's run, main's run and an alpha's run each run alike. Main's
 * sort names the lanes a batch did not pass on its first try by these ids
 * (scripts/batch.mjs), main's check and the alpha's verify call run exactly
 * the named ones (verify.yml's `lanes`, read by selectLanes), and the alpha's
 * proof reads each run's passed lanes back by the same ids
 * (scripts/main-alpha-proof.mjs). verify.yml's linux-tests matrix and
 * source-journeys.yml's full suite list the same groups as TEST_GROUPS and
 * JOURNEY_GROUPS: tests/release-workflows-verification.test.ts holds them
 * equal, since a workflow's matrix cannot read this file.
 */

/** verify.yml's linux-tests groups, in its matrix's order and with its matrix's keys. */
export const TEST_GROUPS = [
  ...[1, 2, 3].map((shard) => ({
    lane: `unit-${shard}`,
    tests: "Unit tests",
    projects: "--project pure --project unit --project unit-isolated",
    shard,
    shards: 3,
  })),
  ...[1, 2].map((shard) => ({
    lane: `integration-${shard}`,
    tests: "Integration tests",
    projects: "--project integration",
    shard,
    shards: 2,
    chromium: true,
  })),
  ...[1, 2].map((shard) => ({
    lane: `environment-${shard}`,
    tests: "Environment checks",
    projects: "--project probe",
    shard,
    shards: 2,
  })),
  { lane: "browser", tests: "Browser tests", projects: "--project browser", shard: 1, shards: 1, chromium: true },
];

/** source-journeys.yml's full suite, in its matrix's order: `desktop` is the serial lane. */
export const JOURNEY_GROUPS = ["desktop", "parallel"].flatMap((lane) =>
  [1, 2, 3, 4, 5, 6].map((shard) => ({
    lane,
    shard,
    groups: 6,
    ...(shard === 1 ? { farLinux: true } : {}),
  })),
);

/** A test group's job name, as verify.yml's linux-tests writes it after the trigger. */
export const testGroupName = ({ tests, shard, shards }) =>
  shards > 1 ? `${tests} (Linux; group ${shard}/${shards})` : `${tests} (Linux)`;

const journeyLane = ({ lane, shard }) => `linux-${lane === "desktop" ? "serial" : lane}-${shard}`;

/**
 * verify.yml's lane matrix ids. `parallel` stands for the parallel journeys
 * however the run splits them: one job on the project's Macs, four on
 * GitHub's (parallel-1 to parallel-4).
 */
const MATRIX_LANES = ["linux-checks", "mac"];
const MAC_JOURNEY_LANES = ["parallel", "desktop-1", "desktop-2"];
export const PARALLEL_GROUPS = ["parallel-1", "parallel-2", "parallel-3", "parallel-4"];

/**
 * Every lane main's full check runs that is no journey lane: verify.yml's code
 * checks and build, its native Mac lane and its Linux test groups, and main's
 * Linux startup fixtures (main.yml's startup job). Main's own check reruns
 * these.
 */
export const MAIN_LANES = [...MATRIX_LANES, ...TEST_GROUPS.map((group) => group.lane), "startup"];

/**
 * Every journey lane: the Mac's parallel and desktop journeys and the twelve
 * Linux journey groups. Main's full check runs the Mac ones with only the
 * journeys that need a Mac; a batch and an alpha run them with every
 * journey, which holds the ones main runs, so an alpha's run of one stands
 * for main's too.
 */
export const JOURNEY_LANES = [...MAC_JOURNEY_LANES, ...JOURNEY_GROUPS.map(journeyLane)];

/**
 * What verify.yml runs for a `lanes` list: the lane matrix (with `parallel`
 * as `parallel` given, the run's own split), the linux-tests groups and the
 * Linux journey groups, each in its workflow's order. Startup is main.yml's
 * own job, never verify.yml's, and an id no lane has is refused, so a typo
 * never runs fewer lanes than were named.
 */
export function selectLanes(lanes, parallel = ["parallel"]) {
  const named = new Set(lanes);
  const known = new Set([...MATRIX_LANES, ...MAC_JOURNEY_LANES, ...PARALLEL_GROUPS,
    ...TEST_GROUPS.map((group) => group.lane), ...JOURNEY_GROUPS.map(journeyLane)]);
  const unknown = lanes.filter((lane) => !known.has(lane));
  if (unknown.length > 0) throw new Error(`verify.yml has no lane ${unknown.join(", ")}.`);
  const matrix = [...MATRIX_LANES, "parallel", ...PARALLEL_GROUPS, "desktop-1", "desktop-2"]
    .flatMap((lane) => (lane === "parallel" ? (named.has(lane) ? parallel : []) : named.has(lane) ? [lane] : []));
  return {
    lanes: [...new Set(matrix)],
    tests: TEST_GROUPS.filter((group) => named.has(group.lane)).map(({ lane: _lane, ...group }) => group),
    journeys: JOURNEY_GROUPS.filter((group) => named.has(journeyLane(group))),
  };
}

const green = (job) => job.status === "completed" && job.conclusion === "success";

/**
 * The lanes `jobs` passed, by their names read before the trigger-first
 * rename (scripts/ci-job-names.mjs): verify.yml's jobs under `prefix`, and the
 * startup fixtures under `startup`. A set of jobs passes its lane only when
 * every one of them passed: the parallel journeys as one job or all four.
 */
export function lanesPassed(jobs, prefix = "verify / ", startup = "Linux startup / ") {
  const passed = (name) => jobs.some((job) => job.name === name && green(job));
  const own = (name) => passed(`${prefix}${name}`);
  const lanes = new Set();
  if (own("Code checks and build (Linux)")) lanes.add("linux-checks");
  if (own("Native tests, replay and package (Mac)")) lanes.add("mac");
  if (own("Parallel journeys (Mac)") || [1, 2, 3, 4].every((group) => own(`Parallel journeys (Mac; group ${group}/4)`)))
    lanes.add("parallel");
  for (const group of [1, 2])
    if (own(`Desktop journeys (Mac; group ${group}/2)`)) lanes.add(`desktop-${group}`);
  for (const group of TEST_GROUPS) if (own(testGroupName(group))) lanes.add(group.lane);
  for (const group of JOURNEY_GROUPS)
    if (own(`linux-e2e / journeys (${group.lane} ${group.shard}/${group.groups})`)) lanes.add(journeyLane(group));
  if (passed(`${startup}Automatic startup checks (Linux)`)) lanes.add("startup");
  return lanes;
}
