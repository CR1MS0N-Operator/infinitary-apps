import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { inLanguage } from "./i18n/current.ts";
import { SOURCE_LANGUAGE } from "./i18n/languages.ts";
import { type RunbookManifest, runbookPanelId } from "./runbooks.ts";
import {
  BUILTIN_RUNBOOK_PANEL_TITLES,
  BUILTIN_RUNBOOK_WORDS,
  runbookDescription,
  runbookName,
  runbookPanelTitles,
} from "./runbookWords.ts";

/**
 * Settings words the built-in runbooks from the catalog, so a person who
 * set another language reads their names in it (issue #240). Each
 * `runbook.json` keeps its English as its author's format; these hold the
 * built-in folders and the catalog's table to one another.
 */

const ROOT = resolve(__dirname, "../../resources/runbooks");

const builtins = readdirSync(ROOT, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => {
    const dir = join(ROOT, entry.name);
    const manifest = JSON.parse(readFileSync(join(dir, "runbook.json"), "utf8")) as RunbookManifest;
    const panels = (manifest.panels ?? []).map((folder) => ({
      id: runbookPanelId(manifest, folder),
      title: (
        JSON.parse(readFileSync(join(dir, folder, "manifest.json"), "utf8")) as { title: string }
      ).title,
    }));
    return { manifest, panels };
  });

describe("the built-in runbooks' words", () => {
  it("word every built-in from the catalog, its English the manifest's", () => {
    expect(builtins.length).toBeGreaterThan(0);
    for (const { manifest, panels } of builtins) {
      const book = { ...manifest, source: "builtin" as const, panels };
      const english = inLanguage(SOURCE_LANGUAGE, () => ({
        name: runbookName(book),
        description: runbookDescription(book),
        panels: runbookPanelTitles(book),
      }));
      expect(BUILTIN_RUNBOOK_WORDS[manifest.id], manifest.id).toBeDefined();
      expect(english, manifest.id).toEqual({
        name: manifest.name,
        description: manifest.description,
        panels: panels.map((panel) => panel.title),
      });
      for (const panel of panels)
        expect(BUILTIN_RUNBOOK_PANEL_TITLES[panel.id], panel.id).toBeDefined();
    }
  });

  it("name no runbook or panel the app does not ship", () => {
    const ids = new Set(builtins.map(({ manifest }) => manifest.id));
    const panelIds = new Set(builtins.flatMap(({ panels }) => panels.map((panel) => panel.id)));
    expect(Object.keys(BUILTIN_RUNBOOK_WORDS).filter((id) => !ids.has(id))).toEqual([]);
    expect(Object.keys(BUILTIN_RUNBOOK_PANEL_TITLES).filter((id) => !panelIds.has(id))).toEqual([]);
  });

  it("keep the words of a runbook added from elsewhere or made yours, even under a built-in's id", () => {
    const copy = {
      id: "sequences",
      name: "My workflows",
      description: "Plans before it builds.",
      source: "personal" as const,
      panels: [{ id: "batches-panel", title: "My batches" }],
    };
    const shown = inLanguage("zh-Hans", () => ({
      name: runbookName(copy),
      description: runbookDescription(copy),
      panels: runbookPanelTitles(copy),
    }));
    expect(shown).toEqual({
      name: "My workflows",
      description: "Plans before it builds.",
      panels: ["My batches"],
    });
  });
});
