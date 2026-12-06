import type { Scenario } from "../mockProvider";

/**
 * A project proposed after a crewmate's report (the setup card, docs/fleet.md
 * "Asking the first mate to add a project"): a crewmate briefed with "report that
 * the runner fixes need the folder at <path>" ends its turn with a report
 * saying that folder must be set up as a project first, which reaches the
 * Firstmate as an [fm-op]; the mock Firstmate then proposes it with
 * app_change project-setup, naming the work it starts once it is added.
 */
export const PROPOSE_PROJECT_PROMPT_MARKER = "report that the runner fixes need the folder at ";
export const PROPOSE_NEW_WORK_PROMPT_MARKER = "propose new project with work:";
export const PROPOSE_BATCH_PROMPT_MARKER = "propose batch projects:";
const PROPOSE_PROJECT_REPORT_NEEDLE = "set up as a project first";
export const MOCK_PROPOSED_WORK = "open the pull request for the runner fixes";
export const MOCK_NEW_PROJECT_WORK = "Build a habit tracker web app";
export const MOCK_BATCH_PROPOSED_WORK = "bring over the queued tasks";

export const projectProposal: Scenario =
  () =>
  ({ isFirstmate, wantsStream, latestUserTail, hasToolResults }) => {
    if (!wantsStream || hasToolResults) return undefined;
    if (isFirstmate && latestUserTail.includes(PROPOSE_BATCH_PROMPT_MARKER)) {
      const raw = latestUserTail
        .slice(
          latestUserTail.indexOf(PROPOSE_BATCH_PROMPT_MARKER) + PROPOSE_BATCH_PROMPT_MARKER.length,
        )
        .split(/["\\\s]/)[0];
      const paths = (raw ?? "").split("|").filter(Boolean);
      const notes = [
        "Suggested Careful from kunchenguid/firstmate",
        "Optional companion tool",
        "Needs folder on disk",
      ];
      return {
        calls: [
          {
            name: "app_change",
            args: {
              action: "project-setup",
              value: {
                kind: "batch",
                projects: paths.map((path, index) => ({
                  kind: "adopt",
                  path,
                  ...(index === 0 ? { rigor: "reviewed" } : {}),
                  ...(notes[index] ? { note: notes[index] } : {}),
                })),
                work: MOCK_BATCH_PROPOSED_WORK,
              },
              evidence: "the captain asked to add these projects together",
            },
          },
        ],
      };
    }
    if (isFirstmate && latestUserTail.includes(PROPOSE_NEW_WORK_PROMPT_MARKER)) {
      const name =
        latestUserTail
          .slice(
            latestUserTail.indexOf(PROPOSE_NEW_WORK_PROMPT_MARKER) +
              PROPOSE_NEW_WORK_PROMPT_MARKER.length,
          )
          .split(/["\\\s]/)[0] || "habit-tracker";
      return {
        calls: [
          {
            name: "app_change",
            args: {
              action: "project-setup",
              value: { kind: "init", name, work: MOCK_NEW_PROJECT_WORK },
              evidence: "the captain asked to build a habit tracker web app in a new project",
            },
          },
        ],
      };
    }
    if (isFirstmate && latestUserTail.includes(PROPOSE_PROJECT_REPORT_NEEDLE)) {
      const path = latestUserTail.match(
        new RegExp(`folder at (\\S+) ${PROPOSE_PROJECT_REPORT_NEEDLE}`),
      )?.[1] as string;
      return {
        calls: [
          {
            name: "app_change",
            args: {
              action: "project-setup",
              value: { kind: "adopt", path, work: MOCK_PROPOSED_WORK },
              evidence: "the crewmate reported the runner fixes need this project",
            },
          },
        ],
      };
    }
    if (!isFirstmate && latestUserTail.includes(PROPOSE_PROJECT_PROMPT_MARKER)) {
      const path = latestUserTail.match(
        new RegExp(`${PROPOSE_PROJECT_PROMPT_MARKER}([^"\\\\\\s]+)`),
      )?.[1];
      return {
        text: `The runner fixes need the folder at ${path} ${PROPOSE_PROJECT_REPORT_NEEDLE}.`,
      };
    }
    return undefined;
  };
