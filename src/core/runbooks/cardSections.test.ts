import { cpSync } from "node:fs";
import { join } from "node:path";
import { runbookManifestSchema } from "@shared/runbooks";
import { describe, expect, it } from "vitest";
import {
  SCREEN_READER_FILES,
  SCREEN_READER_MANIFEST,
  SHORT_VALIDATION_MANIFEST,
  SHORT_VALIDATION_SECTION,
  writeScreenReaderRunbook,
  writeShortValidationRunbook,
} from "../../../tests/helpers/cardSectionRunbook";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { openInMemoryDatabase } from "../storage/db";
import { SettingsStore } from "../storage/settingsStore";
import { readCardSections } from "./cardSections";
import { Runbooks } from "./runbooks";

/**
 * INF-8259's approved plan: a runbook declares a card section in its own
 * files, and a person writing one hears what is wrong with them. A file
 * the app cannot read makes the runbook invalid, its reason naming the
 * section and the file, shown where the person's runbooks are listed.
 */
const read = (replace: Record<string, string>) => () =>
  readCardSections(writeScreenReaderRunbook(replace), SCREEN_READER_MANIFEST);

describe("a runbook's card section files", () => {
  it("name the section and file of each problem", () => {
    expect(read({ "sections/pages.card.html": "<p>{{title | upper}}</p>" })).toThrow(
      "The card section screen-reader's card template sections/pages.card.html: {{title | upper}} is not a tag this fill reads.",
    );
    expect(read({ "sections/pages.pull-request.md": "{{#pages}}* {{page}}" })).toThrow(
      "The card section screen-reader's pull request template sections/pages.pull-request.md: {{#pages}} is never closed.",
    );
    expect(read({ "sections/pages.schema.json": "{ not json" })).toThrow(
      "The card section screen-reader's schema sections/pages.schema.json is not a JSON Schema the app reads",
    );
    expect(read({ "messages/en.json": JSON.stringify({ footLabel: "Screen reader" }) })).toThrow(
      "The card section screen-reader's foot names footPages, which messages/en.json does not give.",
    );
    expect(
      read({ "messages/de.json": JSON.stringify({ footLabel: "Bildschirmleser {name}" }) }),
    ).toThrow("messages/de.json: footLabel may fill only {count}.");
    expect(read({ "messages/klingon.json": "{}" })).toThrow(
      "messages/klingon.json names no language",
    );
  });

  it("make a person's runbook unavailable with the reason, and leave it readable once fixed", () => {
    const personal = scratchDir("inf-card-section-runbooks-");
    const folder = join(personal, SCREEN_READER_MANIFEST.id);
    cpSync(
      writeScreenReaderRunbook({ "sections/pages.card.html": "<p>{{> missing}}</p>" }),
      folder,
      { recursive: true },
    );
    const books = new Runbooks(
      join(process.cwd(), "resources/runbooks"),
      new SettingsStore(openInMemoryDatabase()),
      () => [],
      personal,
    );
    expect(books.list().find((book) => book.source === "personal")).toMatchObject({
      description: "This runbook is not available.",
      error: "The card section screen-reader: {{>missing}} names no partial file.",
    });
    cpSync(
      writeScreenReaderRunbook({
        "sections/pages.card.html": SCREEN_READER_FILES["sections/pages.card.html"] ?? "",
      }),
      folder,
      {
        recursive: true,
      },
    );
    expect(books.list().find((book) => book.source === "personal")).toMatchObject({
      id: SCREEN_READER_MANIFEST.id,
    });
  });
});

/**
 * INF-8259's approved plan, part 2: a runbook replaces the app's Live
 * validation section by declaring its id, and only a declaration drawn from
 * that record may use the id.
 */
describe("a runbook's section for a host record", () => {
  const manifest = (section: Record<string, unknown>) =>
    runbookManifestSchema.safeParse({
      ...SHORT_VALIDATION_MANIFEST,
      cardSections: [{ ...SHORT_VALIDATION_SECTION, ...section }],
    });

  it("is found by the record's id once its runbook is on, and refused under another id", () => {
    const personal = scratchDir("inf-record-section-runbooks-");
    cpSync(writeShortValidationRunbook(), join(personal, SHORT_VALIDATION_MANIFEST.id), {
      recursive: true,
    });
    const books = new Runbooks(
      join(process.cwd(), "resources/runbooks"),
      new SettingsStore(openInMemoryDatabase()),
      () => [],
      personal,
    );
    expect(books.cardSection("live-validation")?.declaration).toMatchObject({
      id: "live-validation",
      from: "live-validation",
      title: "Scenarios run live",
    });
    expect(manifest({ id: "short-validation" }).error?.issues[0]?.message).toBe(
      "A section drawn from the live-validation record has the id live-validation.",
    );
  });

  it("is the only declaration that may use the record's id", () => {
    expect(manifest({ from: undefined }).error?.issues[0]?.message).toBe(
      'The id live-validation belongs to the host\'s live-validation record: declare "from": "live-validation" to redraw it, or choose another id.',
    );
    expect(manifest({}).success).toBe(true);
  });
});
