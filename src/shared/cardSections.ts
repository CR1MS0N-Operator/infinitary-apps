import { z } from "zod";

/**
 * A merge card section (docs/forge.md, "A section"; docs/runbooks.md, "Card
 * sections"): a title, a place on the card and a body. A runbook declares
 * one in its own files and the crewmate gives its data, or the crewmate
 * writes one freely; the home fills a declared one when it saves the story,
 * and the saved story keeps the filled card HTML and pull request Markdown.
 */

/**
 * Where a section sits: under one of the story's four headings, inside its
 * How it was checked fold, or under a heading of its own after Checked.
 */
export const CARD_SECTION_PLACES = [
  "why",
  "what-changed",
  "before-after",
  "checked",
  "how-it-was-checked",
  "heading",
] as const;
export type CardSectionPlace = (typeof CARD_SECTION_PLACES)[number];

/**
 * The order number of the app's own words at a place, which a section's
 * `order` sorts against; a section without one goes after them. Under
 * Checked and inside How it was checked the app holds no words of its own:
 * its default sections stand there (`resources/card-sections`), Live
 * validation at 20 and the checked facts at 30 under Checked, and the
 * crewmate's lines at 50 inside the fold.
 */
export const CARD_SECTION_APP_ORDER = {
  content: 50,
} as const;

/**
 * What the host draws a section from (`from`), a closed list: its
 * validation record, or the story's own checked facts or verification
 * lines, which the crewmate gives as the story's `checked` and
 * `verification`. The host gives such a section's data each time it draws
 * the card or the pull request, and a crewmate never gives it as a
 * section. Each one's section id is its own name, so a runbook replaces
 * the app's default section by declaring that id (docs/forge.md, "A
 * section").
 */
export const CARD_SECTION_RECORDS = ["live-validation", "checked", "verification"] as const;
export type CardSectionRecord = (typeof CARD_SECTION_RECORDS)[number];

/**
 * Where each record's data comes from, as a refusal names it to the
 * crewmate: the checked facts and verification lines are the story's own
 * fields, which the crewmate gives there.
 */
export const CARD_SECTION_RECORD_WORDS: Record<CardSectionRecord, string> = {
  // i18n-exempt: part of a refusal served to the crewmate
  "live-validation": "its own live-validation record",
  // i18n-exempt: part of a refusal served to the crewmate
  checked: "the story's own checked facts, which you give as the story's checked field",
  // i18n-exempt: part of a refusal served to the crewmate
  verification:
    "the story's own verification lines, which you give as the story's verification field",
};

export function isCardSectionRecord(id: string): id is CardSectionRecord {
  return (CARD_SECTION_RECORDS as readonly string[]).includes(id);
}

export const CARD_SECTIONS_MAX = 8;

const sectionId = z
  .string()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  .max(64);
const sectionTitle = z.string().trim().min(1).max(100);
const order = z.number().int().min(0).max(1000);
/** A section's data travels as JSON and is saved with the story, so it stays small. */
const SECTION_DATA_MAX = 20_000;
const sectionData = z.json().refine((data) => JSON.stringify(data).length <= SECTION_DATA_MAX, {
  // i18n-exempt: served to the crewmate as a tool answer
  message: "A section's data is at most 20,000 characters of JSON.",
});

/** A runbook manifest's `cardSections` entry; each path stays inside the runbook's folder. */
export const cardSectionDeclarationSchema = z
  .strictObject({
    id: sectionId,
    title: sectionTitle,
    place: z.enum(CARD_SECTION_PLACES),
    order: order.optional(),
    /** The host record the data comes from, in place of the crewmate (`CARD_SECTION_RECORDS`). */
    from: z.enum(CARD_SECTION_RECORDS).optional(),
    /** A JSON Schema file the data must match: the crewmate's, or the host's for a section drawn from a record. */
    schema: z.string().min(1),
    /** The card template, filled with each value escaped as HTML text. */
    card: z.string().min(1),
    /** The pull request template, filled with each value escaped as Markdown text. */
    pullRequest: z.string().min(1),
    /** Shared files the templates draw with `{{>name}}`, by name. */
    partials: z.record(z.string().regex(/^[A-Za-z0-9_-]+$/), z.string().min(1)).optional(),
    /**
     * A state on the merge card's foot counting a list in the data
     * (docs/card-authoring.md, "The fact strip"): `label` and `value` name
     * words in the runbook's `messages/<language>.json`, `value` filled with
     * `{count}`, and `count` names the list. `rest` is a template whose plain
     * text the state shows on rest.
     */
    foot: z
      .strictObject({
        label: z.string().min(1),
        value: z.string().min(1),
        count: z.string().min(1),
        rest: z.string().min(1).optional(),
      })
      .optional(),
  })
  .superRefine((section, context) => {
    if (section.from !== undefined && section.from !== section.id)
      context.addIssue({
        code: "custom",
        path: ["id"],
        // i18n-exempt: a runbook author's manifest problem, shown with the runbook
        message: `A section drawn from the ${section.from} record has the id ${section.from}.`,
      });
    else if (section.from === undefined && isCardSectionRecord(section.id))
      context.addIssue({
        code: "custom",
        path: ["from"],
        // i18n-exempt: a runbook author's manifest problem, shown with the runbook
        message: `The id ${section.id} belongs to the host's ${section.id} record: declare "from": "${section.id}" to redraw it, or choose another id.`,
      });
  });
export type CardSectionDeclaration = z.infer<typeof cardSectionDeclarationSchema>;

/** What a crew section asks every story to give: a section id, or ids any one of which answers it. */
export const cardSectionAskSchema = z.union([sectionId, z.array(sectionId).min(1).max(8)]);
export type CardSectionAsk = z.infer<typeof cardSectionAskSchema>;

/** A declared section as the crewmate gives it: the id an on runbook declares and its data. */
const declaredSectionSchema = z.strictObject({ id: sectionId, data: sectionData });

const pullRequestLines = z.array(z.string().trim().min(1).max(1000)).min(1).max(20);

/** The crewmate's own section: an HTML file read as a free-form part is, and the lines the pull request carries. */
export type FreeSectionDraft = {
  title: string;
  place: CardSectionPlace;
  order?: number;
  body: string;
  text: string[];
};
export type CardSectionDraft = z.infer<typeof declaredSectionSchema> | FreeSectionDraft;

const DECLARED_FIELDS = ["id", "data"] as const;
const FREE_FIELDS = ["title", "place", "body", "text"] as const;

/**
 * Either shape as one object: Claude's tool server carries a union of
 * objects only when a `kind` field tells them apart, so the served schema
 * is one object and this refinement keeps the two shapes apart. A declared
 * section's data is a JSON object, which both tool servers carry whole.
 */
export const cardSectionDraftSchema = z
  .strictObject({
    id: sectionId.optional(),
    data: z.record(z.string(), z.unknown()).optional(),
    title: sectionTitle.optional(),
    place: z.enum(CARD_SECTION_PLACES).optional(),
    order: order.optional(),
    body: z.string().min(1).max(4096).optional(),
    text: pullRequestLines.optional(),
  })
  .superRefine((section, context) => {
    const given = (fields: readonly string[]) =>
      fields.filter((field) => (section as Record<string, unknown>)[field] !== undefined);
    const declared = given(DECLARED_FIELDS);
    const free = given([...FREE_FIELDS, "order"]);
    if (declared.length && free.length)
      context.addIssue({
        code: "custom",
        // i18n-exempt: served to the crewmate as a tool answer
        message: `A section is {id, data} or your own {title, place, order?, body, text}, never both; this one gives ${[...declared, ...free].join(", ")}.`,
      });
    else if (declared.length && declared.length !== DECLARED_FIELDS.length)
      context.addIssue({
        code: "custom",
        // i18n-exempt: served to the crewmate as a tool answer
        message: "A declared section gives both id and data.",
      });
    else if (!declared.length && given(FREE_FIELDS).length !== FREE_FIELDS.length)
      context.addIssue({
        code: "custom",
        // i18n-exempt: served to the crewmate as a tool answer
        message: "Your own section gives title, place, body and text.",
      });
    else if (section.data !== undefined && JSON.stringify(section.data).length > SECTION_DATA_MAX)
      context.addIssue({
        code: "custom",
        path: ["data"],
        // i18n-exempt: served to the crewmate as a tool answer
        message: "A section's data is at most 20,000 characters of JSON.",
      });
  }) as unknown as z.ZodType<CardSectionDraft, CardSectionDraft>;

const cardMarkup = z.string().max(60_000);

/** A free section staged where the crewmate runs: its body read, checked and its pictures kept. */
export const stagedFreeSectionSchema = z.strictObject({
  title: sectionTitle,
  place: z.enum(CARD_SECTION_PLACES),
  order: order.optional(),
  card: cardMarkup.min(1),
  text: pullRequestLines,
});
export const stagedCardSectionSchema = z.union([declaredSectionSchema, stagedFreeSectionSchema]);
export type StagedCardSection = z.infer<typeof stagedCardSectionSchema>;

/** Words in each language a runbook gives, by catalog tag; English is always there. */
const languageWords = z
  .record(z.string().max(16), z.string().max(200))
  // i18n-exempt: a saved-data parse failure, never shown to a person
  .refine((words) => typeof words.en === "string", { message: "English words are required." });

/**
 * A section as the saved story keeps it, filled once: a later runbook edit
 * or switch never changes a story already saved. Views and phones read only
 * the card markup the home draws from it.
 */
export const savedCardSectionSchema = z.strictObject({
  /** The declared section's id; absent for the crewmate's own. */
  id: sectionId.optional(),
  title: sectionTitle,
  place: z.enum(CARD_SECTION_PLACES),
  order: order.optional(),
  data: z.json().optional(),
  card: cardMarkup,
  markdown: cardMarkup,
  foot: z
    .strictObject({
      label: languageWords,
      value: languageWords,
      rest: z.string().max(2000).optional(),
    })
    .optional(),
});
export type SavedCardSection = z.infer<typeof savedCardSectionSchema>;

/** A section's order to sort by: one without an order goes after the app's own content. */
export function sectionOrder(section: Pick<SavedCardSection, "order">): number {
  return section.order ?? Number.POSITIVE_INFINITY;
}
