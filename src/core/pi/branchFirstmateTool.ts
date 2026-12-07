import { Type } from "typebox";
import { boundTool } from "../session/tools";

/**
 * `branch_first_mate` (INA2-86): the first mate opens the fleet's next seat
 * and hands it whole projects, which it judges due from the fleet fact's
 * band and its own read of the work (`docs/first-mate-fleet.md`, "A second first
 * mate"). The host holds the ceiling and refuses past it; the judgment is
 * the first mate's, never this tool's.
 */
export function createBranchFirstmateTool(
  branch: (projectKeys: string[]) => Promise<string> | string,
) {
  return boundTool({
    name: "branch_first_mate",
    // i18n-exempt: read by the first mate's model, never shown to a person
    label: "Branch a first mate",
    // i18n-exempt: read by the first mate's model, never shown to a person
    description:
      "Open the fleet's next first mate and hand it whole projects. It takes their crew's reports, their cards and the captain's words about them, and it has the same tools you do. Name the projects by key. The host refuses past the fleet's most first mates, and a branch needs at least one project. Opening one is the fleet's action for this message; say which projects it took.",
    parameters: Type.Object({
      projects: Type.Array(Type.String(), {
        minItems: 1,
        // i18n-exempt: read by the first mate's model, never shown to a person
        description: "Project keys the new first mate owns, such as ALP",
      }),
    }),
    run: async (params) => ({ text: await branch(params.projects) }),
  });
}
