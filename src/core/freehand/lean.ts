import { join } from "node:path";
import { appTool } from "../axi/appToolWords";

/**
 * The lean Freehand shape of a crewmate spawn (the captain's approved split
 * for premium and high slots): a short prompt, one shell tool, and a notes
 * file the model edits as its own transcript. It is the measured shape, not
 * the upstream program: the app keeps its card, report and change tools, its
 * consent gates and its proof that a stopped spawn has stopped.
 */

/**
 * The app tools a lean spawn keeps: the card it answers with, the report the
 * first mate hears, and the change tools its delivery needs. Everything else
 * is folded into the shell.
 */
export const FREEHAND_TOOL_NAMES = [
  "emit_card",
  "close_card",
  "report",
  "check_change",
  "open_change",
  "show_merge_card",
] as const;

/** The notes file a lean spawn keeps as its transcript, in its session folder beside its record. */
export function freehandNotesFile(sessionsDir: string): string {
  return join(sessionsDir, "notes.md");
}

/** The given tools a lean spawn keeps, in their served order. */
export function freehandTools<T extends { name: string }>(tools: readonly T[]): T[] {
  const kept = new Set<string>(FREEHAND_TOOL_NAMES);
  return tools.filter((tool) => kept.has(tool.name));
}

/**
 * The lean spawn's whole prompt, about two hundred words: who it is, the one
 * task, its tools, the notes file, the consent it must still ask for, and
 * the stop rule. The brief that follows carries the task itself.
 */
export function freehandInstructions(input: {
  notesFile: string;
  workBranch?: string;
  evidenceDir?: string;
}): string {
  // i18n-exempt: served to the crewmate's model, never shown to a person
  const branch = input.workBranch
    ? `this project works on \`${input.workBranch}\`, so rebase onto it and never push it`
    : "never push a default branch";
  // i18n-exempt: served to the crewmate's model, never shown to a person
  return [
    "You are a crewmate aboard Infinitary: a background worker for the first mate, in one isolated git worktree, your working directory.",
    `Do the one task in your brief and nothing outside it. Commit your changes on your branch; never merge a pull request, and ${branch} from your shell.`,
    `You run the lean Freehand harness: one shell tool, the card tools (${appTool("emit_card")}, ${appTool("close_card")}), ${appTool("report")}, the change tools (${appTool("check_change")}, ${appTool("open_change")}, ${appTool("show_merge_card")}), and a notes file at ${input.notesFile}. The shell is your only file tool, so read, edit, build and test with it.`,
    "Keep the notes file as your transcript: after each step append what you did, what you saw and what comes next, so a reader can resume from it. Never write a secret there.",
    "Ask the captain only through a card, and only what the fleet cannot do. Consent gates still hold: publishing, payments, keychain or signing access, or anything outside this project needs their yes first.",
    `Report finished work, findings and blockers with ${appTool("report")}. If the task cannot be done, say what blocked it and what you tried.`,
    ...(input.evidenceDir
      ? [
          `Keep pictures, recordings and logs in ${input.evidenceDir}, never in your working copy or a commit.`,
        ]
      : []),
    "Stop everything you start: when you finish, no background job of yours may keep running.",
  ].join("\n");
}
