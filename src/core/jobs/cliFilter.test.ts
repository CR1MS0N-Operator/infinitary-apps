import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { plantProgram } from "../loginShellStub";
import { cliFilterFamily, resolveCliFilterBinary, runCliFilter } from "./cliFilter";

// Intent (INA2-48 Piece 6): only the known noisy command families are
// filtered; everything else passes through untouched. `pnpm test` names no
// runner in its command line, so the package-manager invocation must match
// on its own.

describe("cliFilterFamily", () => {
  it("names the family of each known noisy command", () => {
    expect(cliFilterFamily("pnpm vitest run src/cart")).toBe("vitest");
    expect(cliFilterFamily("pnpm test")).toBe("vitest");
    expect(cliFilterFamily("npm run test -- --watch=false")).toBe("vitest");
    expect(cliFilterFamily("yarn test")).toBe("vitest");
    expect(cliFilterFamily("npx jest src/cart")).toBe("vitest");
    expect(cliFilterFamily("cargo test --lib")).toBe("cargo");
    expect(cliFilterFamily("go test ./...")).toBe("gotest");
    expect(cliFilterFamily("pnpm exec tsc --noEmit")).toBe("tsc");
    expect(cliFilterFamily("git diff HEAD")).toBe("gitdiff");
  });

  it("leaves unknown commands and near-miss words unfiltered", () => {
    expect(cliFilterFamily("echo latest build")).toBeUndefined();
    expect(cliFilterFamily("pnpm build")).toBeUndefined();
    expect(cliFilterFamily("pnpm test:unit --run")).toBe("vitest");
    expect(cliFilterFamily("cargo build")).toBeUndefined();
    expect(cliFilterFamily("git status")).toBeUndefined();
    expect(cliFilterFamily("make contest")).toBeUndefined();
  });
});

describe("runCliFilter", () => {
  it("gives up on a wedged filter instead of leaving the answer unsettled", async () => {
    const dir = scratchDir("infinitary-cli-filter-wedged-");
    const sleeper = join(dir, "sleeper");
    writeFileSync(sleeper, "#!/bin/sh\nsleep 30\n");
    chmodSync(sleeper, 0o755);
    const started = Date.now();
    const result = await runCliFilter(sleeper, "vitest", 1, "FAIL src/a.test.ts\n", 300);
    expect(result).toBeUndefined();
    expect(Date.now() - started).toBeLessThan(5_000);
  });
});

describe("resolveCliFilterBinary", () => {
  it("finds the packaged binary beside the app's resources", () => {
    const dir = scratchDir("infinitary-cli-filter-bin-");
    const base = join(dir, "resources", "cli-filter", "linux-x64");
    plantProgram(base, "infinitary-cli-filter", "unused");
    expect(
      resolveCliFilterBinary(
        { packaged: true, resourcesDir: join(dir, "resources") },
        {},
        "linux",
        "x64",
      ),
    ).toBe(join(base, "infinitary-cli-filter"));
  });

  it("honors the development override and the none opt-out", () => {
    const dir = scratchDir("infinitary-cli-filter-env-");
    const planted = plantProgram(dir, "my-filter", "unused");
    const unpackaged = { packaged: false, resourcesDir: "", projectRoot: dir };
    expect(
      resolveCliFilterBinary(unpackaged, { INFINITARY_CLI_FILTER_BIN: planted }, "linux", "x64"),
    ).toBe(planted);
    expect(
      resolveCliFilterBinary(unpackaged, { INFINITARY_CLI_FILTER_BIN: "none" }, "linux", "x64"),
    ).toBeNull();
  });

  it("answers null when no binary is built, so callers pass output through", () => {
    const dir = scratchDir("infinitary-cli-filter-absent-");
    expect(
      resolveCliFilterBinary({ packaged: true, resourcesDir: dir }, {}, "linux", "x64"),
    ).toBeNull();
  });
});
