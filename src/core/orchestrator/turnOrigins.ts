import { anythingElseOf } from "@shared/cards";
import type { InboxRow } from "../storage/inboxStore";
import { type AutomationOrigin, runSelector } from "../tasks/taskOrigin";
import type { TurnOrigin } from "./askCapture";

/**
 * The origin one served wake offers the work a turn files or starts
 * (INF-2326): an automation run names its automation as it was named when
 * it ran; the captain's click on a first mate card, or the choice that
 * closed an answer task, names the card, the button's words and what they
 * wrote with it; a crewmate's report names its task, and the captain's words
 * it passes on with when he typed them (INF-3202). A script's click is not
 * the captain's; any other typed wake about a task offers the automation
 * run that task leads back to, and none when it leads to none or tells of
 * the captain's own Start. An automation run is named by its rule's id, and
 * by that id and its number (`runSelector`), which tells two runs of one
 * rule apart.
 */
export function turnOriginOf(
  row: InboxRow,
  keyOf: (taskId: string) => string | undefined,
  /** The automation a task leads back to with no words of the captain's (`TaskCapture.automationLead`). */
  leadOf: (taskId: string) => AutomationOrigin | undefined = () => undefined,
): TurnOrigin | undefined {
  const facts = row.facts;
  switch (facts?.kind) {
    case "scheduled": {
      if (!facts.rule) return undefined;
      const origin: AutomationOrigin = {
        kind: "automation",
        ruleId: facts.rule.id,
        ...(facts.rule.name ? { name: facts.rule.name } : {}),
        ...(facts.run !== undefined ? { run: facts.run } : {}),
      };
      return { origin, refs: runRefs(origin) };
    }
    case "card-choice": {
      if (facts.to !== "firstmate" || facts.source === "frame") return undefined;
      const written = anythingElseOf(facts.choice.answers);
      const files = facts.choice.carried?.keptFiles;
      return {
        origin: {
          kind: "chose",
          cardId: facts.card.id ?? "",
          card: facts.card.title,
          choice: facts.choice.label,
          ...(written ? { written } : {}),
          ...(files?.length ? { keptFiles: files } : {}),
        },
        refs: facts.card.id ? [facts.card.id] : [],
      };
    }
    case "answer-closed": {
      const { card, choice } = facts.handoff;
      const files = facts.carried?.keptFiles;
      return {
        origin: {
          kind: "chose",
          cardId: card.id,
          card: card.title,
          choice: choice.label,
          ...(files?.length ? { keptFiles: files } : {}),
        },
        refs: [card.id],
      };
    }
    case "report": {
      const key = keyOf(facts.task.id);
      return {
        origin: {
          kind: "report",
          taskId: facts.task.id,
          ...(facts.captainWords ? { words: facts.captainWords } : {}),
        },
        refs: [facts.task.id, ...(key ? [key] : [])],
      };
    }
    default: {
      // A notice about a task an automation leads to offers that automation's
      // run, so work filed while serving it stays the crew's (INF-7712 part
      // 1); one about the captain's own Start is theirs and offers none.
      const captains =
        facts?.kind === "captain-start" || (facts && "by" in facts && facts.by === "captain");
      const lead = facts && row.ref && !captains ? leadOf(row.ref) : undefined;
      if (!lead || !row.ref) return undefined;
      const key = keyOf(row.ref);
      return { origin: lead, refs: [row.ref, ...(key ? [key] : []), ...runRefs(lead)] };
    }
  }
}

function runRefs(run: AutomationOrigin): string[] {
  const exact = runSelector(run);
  return exact === run.ruleId ? [run.ruleId] : [run.ruleId, exact];
}
