import type { RestartCase } from "../../scripts/evals/taskRestart.ts";

/**
 * A task-restart case retelling a real builder task (INF-9218's plan, part upfront-picture-words):
 * a seen one removes a footer link a person sees, an unseen one adds a docs sentence. Each runs
 * against `mirror` at `base`, a real project at a real commit.
 */
export const restartCase = (seen: boolean, mirror: string, base: string): RestartCase => ({
  id: seen ? "footer-link" : "docs-sentence",
  seen,
  mirror,
  base,
  install: "true",
  delivery: "queue-pr",
  intent: seen
    ? {
        goal: "Remove the help email from the landing page footer.",
        userWords:
          "we should remove the help email from the landing page footer. showing an email right there invites spam",
        constraints: [{ kind: "minimal-diff" }],
      }
    : {
        goal: "Add a sentence to docs/testing.md saying a journey's stand-ins live beside it.",
        userWords: "",
      },
  pictures: [],
  files: [],
  extra: "",
  views: seen ? ["The landing page footer"] : [],
});

/** A whole story the production story tools stage, at `base` and `head`. */
export const restartStory = (base: string, extra: Record<string, unknown>) => ({
  title: "fix(site): remove the help email from the footer",
  base,
  head: base,
  publishable: true,
  why: ["An email shown in the footer invites spam."],
  whatChanged: ["The footer no longer shows the help email."],
  before: ["The footer listed the help email."],
  after: ["The footer lists Home, Privacy, Terms, Docs and Discord."],
  checked: [{ check: "npm run check", result: "Passed at head" }],
  verification: ["npm run check"],
  risk: Object.fromEntries(
    ["blast", "behavior", "undo", "evidence", "sensitivity", "novelty", "deps"].map((key) => [
      key,
      { level: "low", why: "One footer link" },
    ]),
  ),
  requiredActions: [],
  unfinished: [],
  views: [],
  ...extra,
});
