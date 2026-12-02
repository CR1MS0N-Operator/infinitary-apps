import {
  CARD_SECTION_APP_ORDER,
  type CardSectionPlace,
  type SavedCardSection,
  sectionOrder,
} from "@shared/cardSections";

type AppContent = Partial<Record<keyof typeof CARD_SECTION_APP_ORDER, string | undefined>>;

/**
 * What one place of a story holds, in order (docs/forge.md, "A section"):
 * the app's own content at its documented order numbers and each section
 * at its own, a section without one after the app's content. At an equal
 * number the app's content comes first, then sections in the order the
 * home saved them. A `heading` names each section's title as its heading.
 */
export function placed(
  sections: readonly SavedCardSection[] | undefined,
  kind: "card" | "markdown",
): (place: CardSectionPlace, app: AppContent, heading?: (title: string) => string) => string[] {
  return (place, app, heading) => {
    const items = [
      ...Object.entries(app).flatMap(([key, text]) =>
        text ? [{ order: CARD_SECTION_APP_ORDER[key as keyof AppContent], app: true, text }] : [],
      ),
      ...(sections ?? [])
        .filter((section) => section.place === place)
        .flatMap((section) => {
          const body = kind === "card" ? section.card : section.markdown;
          const text = heading
            ? [heading(section.title), body].filter(Boolean).join(kind === "card" ? "\n" : "\n\n")
            : body;
          return text ? [{ order: sectionOrder(section), app: false, text }] : [];
        }),
    ];
    return items
      .map((item, index) => ({ ...item, index }))
      .sort((a, b) => a.order - b.order || Number(b.app) - Number(a.app) || a.index - b.index)
      .map((item) => item.text);
  };
}
