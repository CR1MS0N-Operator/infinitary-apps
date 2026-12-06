import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { staleGeneratedFile } from "./github-errors.ts";

// The app's default card sections are files a person reads and a runbook
// copies (docs/forge.md, "A section"); every bundle and plain-Node consumer
// draws them from this copy, which cannot depend on where the files sit.
const root = fileURLToPath(new URL("../resources/card-sections/", import.meta.url));
const output = fileURLToPath(
  new URL("../src/core/forge/appCardSections.generated.json", import.meta.url),
);
const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) =>
      entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)],
    )
    .sort();
const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));
const files = Object.fromEntries(
  walk(root)
    .map((path) => relative(root, path).split(sep).join("/"))
    .filter((path) => path !== "manifest.json")
    .map((path) => [path, readFileSync(join(root, path), "utf8")]),
);
const text = `${JSON.stringify({ manifest, files }, null, 2)}\n`;
if (process.argv.includes("--check")) {
  if (readFileSync(output, "utf8") !== text)
    throw staleGeneratedFile(
      "src/core/forge/appCardSections.generated.json",
      "node scripts/generate-card-sections.ts",
    );
} else writeFileSync(output, text);
