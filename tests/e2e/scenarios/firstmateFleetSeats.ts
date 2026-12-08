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

export const FLEET_OPEN_MARKER = "fleet proof: branch this project off";
export const FLEET_ROUTE_MARKER = "fleet proof: which seat takes this";
export const FLEET_UNMATCHED_MARKER = "fleet proof: words about no project";
export const FLEET_CEILING_MARKER = "fleet proof: branch past the most";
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
    return ({ isFirstmate, latestUserTail, body, replyCheck }) => {
      if (!isFirstmate || replyCheck) return undefined;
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
