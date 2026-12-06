import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CardSectionDeclaration } from "@shared/cardSections";
import type { RunbookManifest } from "@shared/runbooks";
import type { RankedCardSection } from "../../src/core/orchestrator/storySections";
import { readCardSections } from "../../src/core/runbooks/cardSections";
import { scratchDir } from "./scratchDirs";

/**
 * A personal runbook a person might write for their own projects: a screen
 * reader pass whose merge card section lists each page read aloud and its
 * result. It names nothing the app knows, so a test of it shows a runbook
 * shapes the card through its own files alone (docs/runbooks.md, "Card
 * sections").
 */
export const SCREEN_READER_MANIFEST = {
  id: "screen-reader-pass",
  name: "Screen reader pass",
  description: "Read each changed page aloud with a screen reader before the merge.",
  author: "You",
  version: "1.0.0",
  crew: [{ file: "crew.md", asks: ["screen-reader"] }],
  cardSections: [
    {
      id: "screen-reader",
      title: "Screen reader",
      place: "checked",
      order: 40,
      schema: "sections/pages.schema.json",
      card: "sections/pages.card.html",
      pullRequest: "sections/pages.pull-request.md",
      foot: { label: "footLabel", value: "footPages", count: "pages" },
    },
  ],
} satisfies RunbookManifest;

export const SCREEN_READER_FILES: Record<string, string> = {
  "runbook.json": JSON.stringify(SCREEN_READER_MANIFEST, null, 2),
  "crew.md":
    "Read each changed page aloud with the system screen reader and give the section screen-reader.\n",
  "sections/pages.schema.json": JSON.stringify({
    type: "object",
    additionalProperties: false,
    required: ["pages"],
    properties: {
      pages: {
        type: "array",
        minItems: 1,
        maxItems: 6,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["page", "result"],
          properties: {
            page: { type: "string", minLength: 1, maxLength: 200 },
            result: { enum: ["passed", "failed"] },
            note: { type: "string", minLength: 1, maxLength: 500 },
          },
        },
      },
    },
  }),
  "sections/pages.card.html":
    "<section data-screen-reader><p><strong>{{title}}</strong> · {{pages.length}} read aloud</p><ul>{{#pages}}<li>{{page}}: {{result}}{{#note}}. {{note}}{{/note}}</li>{{/pages}}</ul></section>\n",
  "sections/pages.pull-request.md":
    "**{{title}}** · {{pages.length}} read aloud\n\n{{#pages}}* {{page}}: {{result}}{{#note}}. {{note}}{{/note}}\n{{/pages}}\n",
  "messages/en.json": JSON.stringify({
    footLabel: "Screen reader",
    footPages: { plural: "count", one: "{count} page", other: "{count} pages" },
  }),
  "messages/de.json": JSON.stringify({
    footLabel: "Bildschirmleser",
    footPages: { plural: "count", one: "{count} Seite", other: "{count} Seiten" },
  }),
};

/** The runbook written into a fresh folder, with any file replaced. */
export function writeScreenReaderRunbook(replace: Record<string, string> = {}): string {
  const root = scratchDir("infinitary-screen-reader-runbook-");
  for (const [file, text] of Object.entries({ ...SCREEN_READER_FILES, ...replace })) {
    mkdirSync(join(root, file, ".."), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  return root;
}

/** The runbook's sections as the home looks them up, first in the runbook order. */
export function screenReaderLookup(root = writeScreenReaderRunbook()) {
  const sections = readCardSections(root, SCREEN_READER_MANIFEST);
  return (id: string): RankedCardSection | undefined => {
    const found = sections.find((section) => section.declaration.id === id);
    return found ? { ...found, rank: 0 } : undefined;
  };
}

/**
 * A personal runbook that redraws Live validation as a short list, by
 * declaring the host record's own section id (docs/forge.md, "A section"):
 * a person who wants the scenarios and results without the evidence table.
 * Its templates draw the approvals too, which only the card's data carries.
 */
export const SHORT_VALIDATION_SECTION = {
  id: "live-validation",
  title: "Scenarios run live",
  place: "checked",
  order: 20,
  from: "live-validation",
  schema: "sections/validation.schema.json",
  card: "sections/validation.card.html",
  pullRequest: "sections/validation.pull-request.md",
} satisfies CardSectionDeclaration;

export const SHORT_VALIDATION_MANIFEST = {
  id: "short-validation",
  name: "Short validation",
  description: "Show live validation as one line per scenario.",
  author: "You",
  version: "1.0.0",
  cardSections: [SHORT_VALIDATION_SECTION],
} satisfies RunbookManifest;

export const SHORT_VALIDATION_FILES: Record<string, string> = {
  "runbook.json": JSON.stringify(SHORT_VALIDATION_MANIFEST, null, 2),
  "sections/validation.schema.json": JSON.stringify({
    type: "object",
    required: ["label", "rows", "approvals"],
    properties: {
      label: { type: "string" },
      rows: {
        type: "array",
        items: {
          type: "object",
          required: ["action", "result"],
          properties: { action: { type: "string" }, result: { type: "string" } },
        },
      },
      approvals: { type: "array" },
    },
  }),
  "sections/validation.card.html":
    "<section data-short-validation><p><strong>{{title}}</strong> · {{label}}</p><ul>{{#rows}}<li>{{action}}: {{result}}</li>{{/rows}}</ul><ul>{{#approvals}}<li>Approved: {{source}}</li>{{/approvals}}</ul></section>\n",
  "sections/validation.pull-request.md":
    "**{{title}}** · {{label}}\n{{#rows}}\n- {{action}}: {{result}}{{/rows}}{{#approvals}}\n- Approved: {{source}}{{/approvals}}\n",
};

/** The short validation runbook written into a fresh folder, with any file replaced. */
export function writeShortValidationRunbook(replace: Record<string, string> = {}): string {
  const root = scratchDir("infinitary-short-validation-runbook-");
  for (const [file, text] of Object.entries({ ...SHORT_VALIDATION_FILES, ...replace })) {
    mkdirSync(join(root, file, ".."), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  return root;
}

/**
 * A personal runbook that redraws the checked facts as a two-column table,
 * by declaring the story field's own section id (docs/forge.md, "A
 * section"): a person who wants each check and its result side by side.
 * The crewmate still gives the facts as the story's `checked`.
 */
export const CHECKS_TABLE_SECTION = {
  id: "checked",
  title: "Checks run",
  place: "checked",
  order: 30,
  from: "checked",
  schema: "sections/checks.schema.json",
  card: "sections/checks.card.html",
  pullRequest: "sections/checks.pull-request.md",
} satisfies CardSectionDeclaration;

export const CHECKS_TABLE_MANIFEST = {
  id: "checks-table",
  name: "Checks table",
  description: "Show each checked fact and its result side by side.",
  author: "You",
  version: "1.0.0",
  cardSections: [CHECKS_TABLE_SECTION],
} satisfies RunbookManifest;

export const CHECKS_TABLE_FILES: Record<string, string> = {
  "runbook.json": JSON.stringify(CHECKS_TABLE_MANIFEST, null, 2),
  "sections/checks.schema.json": JSON.stringify({
    type: "object",
    required: ["facts"],
    properties: {
      facts: {
        type: "array",
        items: {
          type: "object",
          required: ["check", "result"],
          properties: { check: { type: "string" }, result: { type: "string" } },
        },
      },
    },
  }),
  "sections/checks.card.html":
    "<table data-checks-table><thead><tr><th>{{title}}</th><th>Result</th></tr></thead><tbody>{{#facts}}<tr><td>{{check}}</td><td>{{result}}</td></tr>{{/facts}}</tbody></table>\n",
  "sections/checks.pull-request.md":
    "| {{title}} | Result |\n| --- | --- |{{#facts}}\n| {{check}} | {{result}} |{{/facts}}\n",
};

/** The checks table runbook written into a fresh folder, with any file replaced. */
export function writeChecksTableRunbook(replace: Record<string, string> = {}): string {
  const root = scratchDir("infinitary-checks-table-runbook-");
  for (const [file, text] of Object.entries({ ...CHECKS_TABLE_FILES, ...replace })) {
    mkdirSync(join(root, file, ".."), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  return root;
}
