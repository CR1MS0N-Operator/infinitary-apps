import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { packagedFiles } from "./helpers/packagedFiles";

/**
 * app.asar holds the built app (out/), package.json and the node modules it
 * needs, and nothing else of the checkout: electron-builder.yml's `files`.
 * Published 0.8.13 and 0.8.14 alphas carried the whole checkout instead,
 * Markdown, sources, tests and a second self-source among it, because a
 * system's `files` list of plain `!` strings became electron-builder's main
 * rule and an ignore-only main rule copies everything.
 */
const PACKAGES = [
  { config: "electron-builder.yml", platform: "mac" },
  { config: "electron-builder.dev.yml", platform: "mac" },
  { config: "electron-builder.linux.yml", platform: "linux" },
  { config: "electron-builder.win.yml", platform: "win" },
];

const root = join(__dirname, "..");

/** Every file of the project folder but node_modules, which electron-builder copies separately. */
function projectFiles(dir = root): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "node_modules" || entry.name === ".git" ? [] : projectFiles(path);
    }
    return [relative(root, path)];
  });
}

describe.each(PACKAGES)("app.asar under $config ($platform)", ({ config, platform }) => {
  it("takes no file of the project folder but package.json and the built app", async () => {
    const copies = await packagedFiles(config, platform);
    const taken = projectFiles().filter((path) => copies(path));
    expect(taken.filter((path) => !path.startsWith("out/"))).toEqual(["package.json"]);
  });

  it("takes the built app without its source maps or Markdown", async () => {
    const copies = await packagedFiles(config, platform);
    expect(copies("out/main/index.js")).toBe(true);
    expect(copies("out/renderer/index.html")).toBe(true);
    expect(copies("out/main/index.js.map")).toBe(false);
    expect(copies("out/main/README.md")).toBe(false);
  });
});
