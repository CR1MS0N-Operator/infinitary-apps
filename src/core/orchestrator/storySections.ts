import {
  CARD_SECTION_RECORD_WORDS,
  isCardSectionRecord,
  type SavedCardSection,
  type StagedCardSection,
} from "@shared/cardSections";
import {
  presentationHtmlText as html,
  presentationMarkdownText as md,
} from "../forge/presentationText";
import { storyPartRefusal } from "../pi/changePresentation";
import {
  type CardSectionDefinition,
  fillCardSection,
  sectionDataRefusal,
} from "../runbooks/cardSections";

/** A declared section and where its runbook stands in the runbook order, which breaks ties between sections. */
export type RankedCardSection = CardSectionDefinition & { rank: number };

type Lookup = (id: string) => RankedCardSection | undefined;

// i18n-exempt: served to the crewmate as a tool answer
const NOT_SAVED = "The story was not saved.";

/**
 * A story's sections filled at the home, once, as the saved story keeps
 * them (docs/forge.md, "A section"): each declared one checked against its
 * runbook's schema and drawn from its templates, each free one kept as the
 * crewmate wrote it. They are kept in the order that breaks ties at a
 * place: declared ones by runbook order, then id, then the crewmate's own in
 * the order given.
 */
export function filledSections(
  staged: readonly StagedCardSection[],
  lookup: Lookup,
): SavedCardSection[] {
  const ranked = staged.map((section, index) => {
    if (!("id" in section)) {
      const lines = section.text.map(md).join("\n\n");
      const saved: SavedCardSection = {
        title: section.title,
        place: section.place,
        ...(section.order === undefined ? {} : { order: section.order }),
        // A heading place draws the title as the heading; elsewhere the section carries it.
        card:
          section.place === "heading"
            ? section.card
            : `<h4>${html(section.title)}</h4>\n${section.card}`,
        markdown: section.place === "heading" ? lines : `**${md(section.title)}**\n\n${lines}`,
      };
      return { saved, rank: Number.POSITIVE_INFINITY, id: "", index };
    }
    if (isCardSectionRecord(section.id))
      throw new Error(
        // i18n-exempt: served to the crewmate as a tool answer
        `Refused: the card section ${section.id} is drawn by the app from ${CARD_SECTION_RECORD_WORDS[section.id]}, never from a story's data. Leave it out of sections. ${NOT_SAVED}`,
      );
    const definition = lookup(section.id);
    if (!definition)
      throw new Error(
        // i18n-exempt: served to the crewmate as a tool answer
        `Refused: no runbook that is on declares the card section ${section.id}. Give only the sections your served guidance names, or write the section yourself with title, place, body and text. ${NOT_SAVED}`,
      );
    const refusal = sectionDataRefusal(definition, section.data);
    // i18n-exempt: served to the crewmate as a tool answer
    if (refusal) throw new Error(`Refused: ${refusal} ${NOT_SAVED}`);
    const saved = fillCardSection(definition, section.data);
    const drawn = storyPartRefusal(saved.card, saved.title);
    if (drawn)
      throw new Error(
        // i18n-exempt: served to the crewmate as a tool answer
        `Refused: the ${saved.title} section's card template draws what a merge card cannot hold: ${drawn} Report this to the first mate; the runbook's files need the fix. ${NOT_SAVED}`,
      );
    return { saved, rank: definition.rank, id: section.id, index };
  });
  return ranked
    .sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id) || a.index - b.index)
    .map(({ saved }) => saved);
}

/**
 * The refusal of a story missing a section the task's served guidance asks
 * for (docs/runbooks.md, "Card sections"), naming each section by its
 * title and schema file; undefined when every ask is answered or names
 * only ids no runbook that is on declares now.
 */
export function unansweredAsk(
  sections: readonly SavedCardSection[],
  asks: readonly (readonly string[])[],
  lookup: Lookup,
): string | undefined {
  const given = new Set(sections.flatMap((section) => (section.id ? [section.id] : [])));
  // An ask none of whose ids an on runbook declares now - the runbook turned
  // off, a copy renaming them, or a typo in a person's runbook - could never
  // be answered, since filledSections refuses an undeclared id.
  // A section the host draws from its record is never in a story's data, so
  // an ask asks only for its other ids.
  const missing = asks
    .map((ask) => ask.filter((id) => !isCardSectionRecord(id)))
    .find((ask) => ask.some((id) => lookup(id)) && !ask.some((id) => given.has(id)));
  if (!missing) return undefined;
  const named = missing.map((id) => {
    const definition = lookup(id);
    return definition
      ? // i18n-exempt: part of the refusal served to the crewmate below
        `${definition.declaration.title} (id ${id}, its data matching ${definition.schemaFile} in its runbook's folder)`
      : `id ${id}`;
  });
  // i18n-exempt: served to the crewmate as a tool answer
  return `Refused: the guidance this task was served asks every story for the card section ${named.join(" or ")}, and this one gives none. Add it to sections as {id, data}. ${NOT_SAVED}`;
}
