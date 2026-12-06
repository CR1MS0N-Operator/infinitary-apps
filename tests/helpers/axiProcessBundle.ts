import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "vite";
import { buildLoadSupervisor } from "../../scripts/build-load-supervisor";
import { scratchDir } from "./scratchDirs";

/**
 * The command process's entry (src/core/axi/axiProcess.ts) built the way
 * the app builds it - one file, its imports inlined - so a test forks the
 * real thing with plain Node, as `sqlProcessBundle` does for the query
 * process. SQLite's native module stays where it is installed, named by its
 * full path, as the app's build keeps it outside the bundle: inlined into an
 * ES module, its `require.main` check throws before the command answers.
 */
export async function bundleAxiProcess(): Promise<string> {
  buildLoadSupervisor();
  // Read from this file's own address so both Vitest and Playwright's ESM loader find the repo root.
  const root = fileURLToPath(new URL("../..", import.meta.url));
  const outDir = scratchDir("infinitary-axi-process-");
  const sqlite = pathToFileURL(
    createRequire(join(root, "package.json")).resolve("better-sqlite3"),
  ).href;
  await build({
    configFile: false,
    logLevel: "silent",
    root,
    resolve: {
      alias: {
        "@core": resolve(root, "src/core"),
        "@shared": resolve(root, "src/shared"),
      },
    },
    ssr: { noExternal: true, target: "node" },
    build: {
      ssr: resolve(root, "src/core/axi/axiProcess.ts"),
      outDir,
      emptyOutDir: false,
      minify: false,
      target: "node24",
      rollupOptions: {
        external: ["better-sqlite3"],
        output: {
          format: "es",
          entryFileNames: "axiProcess.mjs",
          paths: { "better-sqlite3": sqlite },
        },
      },
    },
  });
  return join(outDir, "axiProcess.mjs");
}
