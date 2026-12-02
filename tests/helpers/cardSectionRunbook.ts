import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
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
