import { type Scenario, spentPlanRefusal } from "../mockProvider";

/**
 * Work on a spent Claude account moves to another one
 * (docs/claude-client.md, "Moving work between Claude accounts"). The
 * marked crewmate reports once; the captain's next word for it meets a
 * spent plan once `spent.on` is set, the way Anthropic answers a session
 * allowance used up, and is answered with a short report after that. The
 * plan is spent for one request only: the account the work moves to serves.
 */
export const CLAUDE_SWITCH_MARKER = "tally the anchor chain";
export const CLAUDE_SWITCH_STEER = "and count the shackles too";
export const CLAUDE_SWITCH_FIRST_REPORT = "The anchor chain is tallied: forty fathoms.";
export const CLAUDE_SWITCH_MOVED_REPORT = "The shackles are counted too.";

export function claudeSwitch(spent: { on: boolean; resetsAt: number }): Scenario {
  return () =>
    ({ body, isFirstmate, hasToolResults, latestUserTail }) => {
      if (isFirstmate || !body.includes(CLAUDE_SWITCH_MARKER)) return undefined;
      if (hasToolResults) return { text: "done" };
      if (!latestUserTail.includes(CLAUDE_SWITCH_STEER))
        return { calls: [{ name: "report", args: { text: CLAUDE_SWITCH_FIRST_REPORT } }] };
      if (spent.on) {
        spent.on = false;
        return { refusal: spentPlanRefusal(spent.resetsAt) };
      }
      return { calls: [{ name: "report", args: { text: CLAUDE_SWITCH_MOVED_REPORT } }] };
    };
}
