import { inLanguage } from "./i18n/current";
import { SOURCE_LANGUAGE } from "./i18n/languages";
import * as m from "./i18n/messages.generated";
import { WELCOME_FIRSTMATE_STARTER } from "./welcome";

const english = <T>(word: () => T): T => inLanguage(SOURCE_LANGUAGE, word);

/**
 * The stage greeting (INF-9573, the captain's Approve and build;
 * docs/first-launch.md "The stage greeting"): after sign-in on a new profile,
 * the empty stage asks what to work on first with four outcome starters and
 * the quieter kunchenguid/firstmate line under them. App copy, never a model's.
 */
export type StageGreetingStarterId = "build" | "folder" | "clone" | "find";

export function stageGreetingStarters() {
  return [
    {
      id: "build" as const,
      label: m.welcomeStarterBuild(),
      words: m.welcomeStarterBuildWords(),
    },
    {
      id: "folder" as const,
      label: m.welcomeStarterFolder(),
      words: m.welcomeStarterFolderWords(),
    },
    {
      id: "clone" as const,
      label: m.welcomeStarterClone(),
      words: m.welcomeStarterCloneWords(),
    },
    {
      id: "find" as const,
      label: m.welcomeStarterFind(),
      words: m.welcomeStarterFindWords(),
    },
  ] as const;
}

export const STAGE_GREETING_TITLE = english(() => m.welcomeGreetingTitle());
export const STAGE_GREETING_SUB = english(() => m.welcomeGreetingSub());
export const STAGE_GREETING_STARTERS_LEAD = english(() => m.welcomeGreetingStartersLead());
export const STAGE_GREETING_STARTERS = english(stageGreetingStarters);

/**
 * The stage greeting in English words, as the Firstmate's context carries it
 * so it knows what the new person saw on the empty stage.
 */
export const STAGE_GREETING_ANSWER = `<p>${STAGE_GREETING_SUB}</p>
<p>${STAGE_GREETING_STARTERS_LEAD} ${STAGE_GREETING_STARTERS.map((starter) =>
  starter.id === "folder"
    ? // i18n-exempt: served to the first mate in English
      `${starter.label} (opens the system's folder picker, adds the chosen folder as a project, and puts “In <project>, ” in the message box; a window on another computer or phone puts “${starter.words.trim()}” in the message box)`
    : // i18n-exempt: served to the first mate in English
      `${starter.label} (puts “${starter.words.trim()}” in the message box)`,
).join(", ")}. ${
  // i18n-exempt: served to the first mate in English
  `${WELCOME_FIRSTMATE_STARTER.lead} ${WELCOME_FIRSTMATE_STARTER.label} (opens the system's folder picker and puts “${WELCOME_FIRSTMATE_STARTER.words.trim()}” with the chosen folder path in the message box; a window on another computer or phone puts “${WELCOME_FIRSTMATE_STARTER.words.trim()}” in the message box)`
}.</p>`;
