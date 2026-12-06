import type { LiveValidationSummary } from "@shared/liveValidationSummary";
import { liveValidationSection } from "./recordSections";

/** The pull request's Live validation text, as the app's default section draws it. */
export function validationMarkdown(summary: LiveValidationSummary | undefined): string {
  return summary ? liveValidationSection(summary).markdown : "";
}

/** The merge card's Live validation block, as the app's default section draws it. */
export function validationCard(summary: LiveValidationSummary | undefined): string {
  return summary ? liveValidationSection(summary).card : "";
}
