import { statSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const root = join(__dirname, "..", "..");
const require = createRequire(import.meta.url);

type Stat = { isDirectory(): boolean };
type Matcher = { patterns: string[] };
type BuilderConfig = Record<string, unknown> & {
  directories: { output: string; buildResources: string };
};

/**
 * app-builder-lib's own config loader, file matchers and file walker, reached through
 * electron-builder's dependency graph: the code that picks app.asar's files,
 * not a reading of the YAML.
 */
function appBuilderLib() {
  const electronBuilder = createRequire(require.resolve("electron-builder/package.json"));
  const lib = electronBuilder.resolve("app-builder-lib/package.json").replace(/package\.json$/, "");
  // Loading the config module makes a jiti loader, which creates a cache
  // folder in the temporary folder unless told not to; the YAML configs
  // never use it, and the unit run fails on anything left there.
  const cache = process.env.JITI_FS_CACHE;
  process.env.JITI_FS_CACHE = "false";
  let config: {
    getConfig(projectDir: string, configPath: string, options: null): Promise<BuilderConfig>;
  };
  try {
    config = require(join(lib, "out/util/config/config.js"));
  } finally {
    if (cache === undefined) delete process.env.JITI_FS_CACHE;
    else process.env.JITI_FS_CACHE = cache;
  }
  return {
    getConfig: config.getConfig,
    // The walker that copies each main matcher's files: it widens an
    // ignore-only matcher to everything, which createFilter alone does not.
    AppFileWalker: (
      require(join(lib, "out/util/AppFileWalker.js")) as {
        AppFileWalker: new (
          matcher: Matcher,
          info: unknown,
        ) => { filter: (file: string, stat: Stat) => boolean };
      }
    ).AppFileWalker,
    ...(require(join(lib, "out/fileMatcher.js")) as {
      getMainFileMatchers(
        appDir: string,
        destination: string,
        macroExpander: (pattern: string) => string,
        platformOptions: Record<string, unknown>,
        packager: unknown,
        outDir: string,
        isElectronCompile: boolean,
      ): Matcher[];
    }),
  };
}

/**
 * Whether electron-builder puts a project path into app.asar for `platform`
 * ("mac", "linux" or "win") under `configFile`. It answers for the project
 * folder; node_modules are picked by electron-builder's separate module copier.
 */
export async function packagedFiles(
  configFile: string,
  platform: string,
): Promise<(path: string) => boolean> {
  const { getConfig, getMainFileMatchers, AppFileWalker } = appBuilderLib();
  const config = await getConfig(root, join(root, configFile), null);
  const platformOptions = (config[platform] ?? {}) as Record<string, unknown>;
  const info = {
    projectDir: root,
    buildResourcesDir: join(root, config.directories.buildResources),
    config,
    isPrepackedAppAsar: false,
    debugLogger: { isEnabled: false },
  };
  const expand = (pattern: string) => pattern;
  const outDir = join(root, config.directories.output);
  const filters = getMainFileMatchers(
    root,
    "/app",
    expand,
    platformOptions,
    { info, config },
    outDir,
    false,
  ).map((matcher) => new AppFileWalker(matcher, info).filter);
  return (path) => {
    const absolute = join(root, path);
    let stat: Stat;
    try {
      stat = statSync(absolute);
    } catch {
      // A build output not built here, such as out/main/index.js.map.
      stat = { isDirectory: () => false };
    }
    return filters.some((filter) => filter(absolute, stat));
  };
}
