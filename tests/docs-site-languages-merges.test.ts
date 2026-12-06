import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  GENERATED_PAGES,
  languageProblems,
  readSiteLanguages,
  stamped,
} from "../scripts/docs-site-languages.ts";
import { scratchDir } from "./helpers/scratchDirs";

// INF-9217: two changes that each edited a different part of one English docs
// page, and restamped its translations, clashed in every translation on the
// one fingerprint line both rewrote, so a batch left one of them out. Each
// case combines two such changes to the site's own pages with real git, as a
// batch does, and holds the combination to the languages check.

const site = readSiteLanguages();

/** The page with a line added just before its nth heading (from 0), so at the end of the part before it. */
function beforeHeading(text: string, heading: number, line: string): string {
  let fenced = false;
  let seen = -1;
  const lines = text.split("\n");
  const at = lines.findIndex((each) => {
    if (each.startsWith("```")) fenced = !fenced;
    if (!fenced && /^#{1,6} /.test(each)) seen += 1;
    return seen === heading;
  });
  if (at === -1) throw new Error(`the page has no heading ${heading}`);
  return [...lines.slice(0, at), line, "", ...lines.slice(at)].join("\n");
}

/** Combines two versions of a file from their common one with git's own three-way merge; throws on a clash. */
function combine(base: string, ours: string, theirs: string): string {
  const dir = scratchDir("docs-site-languages-merges-");
  const files = [base, ours, theirs].map((text, index) => {
    const file = join(dir, `${index}.md`);
    writeFileSync(file, text);
    return file;
  });
  return execFileSync("git", ["merge-file", "-p", files[1] ?? "", files[0] ?? "", files[2] ?? ""], {
    encoding: "utf8",
  });
}

describe("the docs site's translated pages in a batch", () => {
  it("combine two changes to neighbouring parts of one English page with no clash", () => {
    const [tag, language] = [...site.languages][0] ?? [];
    if (!tag || !language) throw new Error("the site ships no translated language");
    const name = [...language.pages.keys()].find(
      (page) =>
        !GENERATED_PAGES.has(page) && (site.english.get(page) ?? "").split(/^## /m).length > 3,
    );
    if (!name) throw new Error("no translated page has three sections");
    const english = site.english.get(name) ?? "";
    const translated = language.pages.get(name) ?? "";
    const change = (heading: number) => {
      const edited = beforeHeading(
        english,
        heading,
        `An English sentence before heading ${heading}.`,
      );
      const page = beforeHeading(
        translated,
        heading,
        `A translated sentence before heading ${heading}.`,
      );
      return { english: edited, translated: stamped(page, edited) };
    };
    const [ours, theirs] = [change(1), change(2)];
    const combined = {
      ...site,
      english: new Map(site.english).set(name, combine(english, ours.english, theirs.english)),
      languages: new Map(site.languages).set(tag, {
        ...language,
        pages: new Map(language.pages).set(
          name,
          combine(translated, ours.translated, theirs.translated),
        ),
      }),
    };
    expect(
      languageProblems(combined).filter((problem) =>
        problem.includes(`${language.segment}/${name}`),
      ),
    ).toEqual([]);
  });
});
