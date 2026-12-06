import { RULE_NOTES_MAX_CHARS, ruleNotesTooLong } from "@shared/automation";
import { scanKnowledgeThreat } from "../knowledge/threatScan";

/**
 * A rule's notes refused, never cut, with words the writer acts on: any page
 * past the limit, and a crewmate's that holds planted instructions, a
 * credential or a link that sends data out (docs/automation.md, "A rule's notes").
 */
export function checkNotesPage(page: string, crewmate: boolean): void {
  if (page.length > RULE_NOTES_MAX_CHARS) throw new Error(ruleNotesTooLong(page.length));
  if (!crewmate) return;
  const threat = scanKnowledgeThreat(page);
  if (threat)
    throw new Error(
      `These notes were refused: they hold text that looks like ${threat.pattern === "credential" ? "a credential" : threat.pattern === "url-exfil" ? "a link that sends data out" : "an instruction to ignore your instructions"}. Remove it and hand the notes back again.`,
    );
}
