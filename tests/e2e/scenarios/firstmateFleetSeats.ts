import type { ScriptedCall } from "../../helpers/scriptedCalls";
import type { Scenario, ScenarioAnswer, ScenarioRequest } from "../mockProvider";

/**
 * The first-mate fleet's live proof (INA2-86): the lead branches a second
 * seat off with one project through the real `branch_first_mate` tool, then
 * each seat answers a captain message with its own number, read from the
 * fleet fact the host serves it. The stand-in supplies only the model's
 * words; the seats, lanes, records and routing are the app's own.
 */
export const BRANCH_REPO_ID = "repo-branchlab";
/** The project a seeded repository gets (`repoProjectId`). */
export const BRANCH_PROJECT_ID = `proj-${BRANCH_REPO_ID}`;
export const BRANCH_PROJECT_KEY = "BRA";
export const LEAD_PROJECT_KEY = "LEA";
export const LEAD_REPO_ID = "repo-leadlab";

export const FLEET_OPEN_MARKER = "fleet proof: branch this project off";
export const FLEET_ROUTE_MARKER = "fleet proof: which seat takes this";
export const FLEET_UNMATCHED_MARKER = "fleet proof: words about no project";
export const FLEET_CEILING_MARKER = "fleet proof: branch past the most";
/** Ask the focused seat's first mate to send a crewmate whose report it must take back. */
export const FLEET_BRANCH_REPORT_MARKER = "fleet proof: crewmate for the branch";
export const FLEET_LEAD_REPORT_MARKER = "fleet proof: crewmate for the lead";
export const CREWMATE_GOAL = "Do nothing and report: crewmate for the fleet proof.";
export const crewmateReport = (repo: string) =>
  `The fleet proof crewmate for ${repo} reports back.`;
/** Keep the lead's turn open while the other seat is woken. */
export const FLEET_HOLD_MARKER = "fleet proof: hold this turn";
export const FLEET_HELD_ANSWER = "Seat 1 carried on after holding its turn.";
export const FLEET_CARRY_ON_MARKER = "fleet proof: carry on";
/** Two seats are woken at once; each must answer in its own lane. */
export const FLEET_LANE_MARKER = "fleet proof: keep your lane";
export const FLEET_UNOWNED_MARKER = "fleet proof: words about a project with no seat";
export const SEAT_ANSWER = "Seat";

/** The branch calls that fill the fourth seat and then ask for a fifth. */
const CEILING_CALLS: ScriptedCall[] = ["EX1", "EX2", "EX3", "EX4"].map((key) => ({
  name: "branch_first_mate",
  args: { projects: [key] },
}));

/** The seat number the served fleet fact says is reading the turn. */
function seatReading(body: string): string {
  return body.match(/you: \\"(\d+)\\"/)?.[1] ?? "1";
}

export const firstmateFleetSeats: Scenario = Object.assign(
  (): ((request: ScenarioRequest) => ScenarioAnswer | undefined) => {
    let branched = false;
    let ceilingAsked = false;
    let spawned = 0;
    let requests = 0;
    const handled = new Set<string>();
    const reported = new Set<string>();
    // A spawned crewmate waits for Start: the lead starts it once the spawn
    // result names its key, and the crewmate's report is what the seat takes.
    const pendingStarts = new Map<string, string>();
    return ({ isFirstmate, latestUserTail, body, replyCheck, wantsStream }) => {
      requests += 1;
      console.log(
        `REQ ${requests} fm=${isFirstmate} ws=${wantsStream} len=${body.length} tail=${JSON.stringify(latestUserTail.slice(0, 160))}`,
      );
      if (body.length > 4_000_000) throw new Error("the request body grew past any sane size");
      if (!isFirstmate) {
        // The spawned crewmate: it does its work and reports, which wakes the
        // seat that owns its task's project.
        if (!wantsStream || !body.includes(CREWMATE_GOAL)) return undefined;
        const repo = body.includes(`${CREWMATE_GOAL} ${BRANCH_REPO_ID}`)
          ? BRANCH_REPO_ID
          : LEAD_REPO_ID;
        // The report tool is what ends a crewmate's task; an answer after its
        // result closes the turn.
        if (!reported.has(repo)) {
          reported.add(repo);
          return { calls: [{ name: "report", args: { text: crewmateReport(repo) } }] };
        }
        return { text: "The report is sent." };
      }
      if (replyCheck) return undefined;
      for (const [repo, title] of pendingStarts) {
        const key = new RegExp(`key ([A-Z0-9]+-\\d+), titled \\"${title}\\"`).exec(body)?.[1];
        if (!key) continue;
        pendingStarts.delete(repo);
        return { calls: [{ name: "update_task", args: { task: key, start_now: true } }] };
      }
      if (latestUserTail.includes(FLEET_HOLD_MARKER)) return { held: true };
      const reportRepo = latestUserTail.includes(FLEET_BRANCH_REPORT_MARKER)
        ? BRANCH_REPO_ID
        : latestUserTail.includes(FLEET_LEAD_REPORT_MARKER)
          ? LEAD_REPO_ID
          : undefined;
      // The captain's marker stays in the seat's tail after the report wakes it:
      // one spawn per project, or the report would ask for another crewmate.
      if (reportRepo && !handled.has(reportRepo)) {
        handled.add(reportRepo);
        spawned += 1;
        pendingStarts.set(reportRepo, `Fleet proof crewmate ${spawned}`);
        return {
          calls: [
            {
              name: "spawn_crewmate",
              args: {
                title: `Fleet proof crewmate ${spawned}`,
                goal: `${CREWMATE_GOAL} ${reportRepo}`,
                user_words: latestUserTail,
                repo_id: reportRepo,
              },
            },
          ],
        };
      }
      if (latestUserTail.includes(FLEET_OPEN_MARKER) && !branched) {
        branched = true;
        return {
          calls: [{ name: "branch_first_mate", args: { projects: [BRANCH_PROJECT_KEY] } }],
        };
      }
      if (latestUserTail.includes(FLEET_CEILING_MARKER) && !ceilingAsked) {
        ceilingAsked = true;
        return { calls: CEILING_CALLS };
      }
      if (latestUserTail.includes(FLEET_CARRY_ON_MARKER)) return { text: FLEET_HELD_ANSWER };
      if (latestUserTail.includes(FLEET_LANE_MARKER))
        return { text: `${SEAT_ANSWER} ${seatReading(body)} kept its lane.` };
      if (latestUserTail.includes(FLEET_UNOWNED_MARKER))
        return { text: `${SEAT_ANSWER} ${seatReading(body)} took the unowned project.` };
      if (latestUserTail.includes(FLEET_ROUTE_MARKER))
        return { text: `${SEAT_ANSWER} ${seatReading(body)} took it.` };
      if (latestUserTail.includes(FLEET_UNMATCHED_MARKER))
        return { text: `${SEAT_ANSWER} ${seatReading(body)} took the unowned words.` };
      return undefined;
    };
  },
  // A captain's message wakes the first mate before any built-in script
  // answers it, so this one is asked first on every first mate request.
  { answersFirst: true as const },
);
