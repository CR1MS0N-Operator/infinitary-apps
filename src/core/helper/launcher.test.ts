import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { appLauncher, packageLauncher } from "./launcher";

/**
 * How the Ubuntu, Fedora and Arch packages start themselves again (the
 * captain's choice on the review of INF-8395, route-here): the person's own
 * starts go through the package's launcher, which turns Chromium's sandbox
 * off only where it cannot start, and the devices' commands keep the
 * program itself.
 */

/** An installed package's folder, /opt/infinitary, as the package lays it out. */
function installed(packageType: string, withLauncher: boolean) {
  const dir = scratchDir("infinitary-launcher-");
  const resourcesDir = join(dir, "resources");
  mkdirSync(join(resourcesDir, "launcher"), { recursive: true });
  writeFileSync(join(resourcesDir, "package-type"), `${packageType}\n`);
  if (withLauncher) {
    writeFileSync(join(resourcesDir, "launcher", "infinitary"), "#!/bin/sh\n");
    chmodSync(join(resourcesDir, "launcher", "infinitary"), 0o755);
  }
  return {
    execPath: join(dir, "infinitary"),
    resourcesDir,
    launcher: join(resourcesDir, "launcher", "infinitary"),
  };
}

function launcherFor(at: ReturnType<typeof installed>, program?: boolean) {
  return appLauncher({
    packaged: true,
    platform: "linux",
    execPath: at.execPath,
    appDir: join(at.resourcesDir, "app.asar"),
    resourcesDir: at.resourcesDir,
    env: {},
    onPath: () => undefined,
    ...(program ? { program } : {}),
  });
}

describe("the package's own starts", () => {
  for (const packageType of ["deb", "rpm", "arch"]) {
    it(`the ${packageType} package starts its launcher, and the devices' commands the program`, () => {
      const at = installed(packageType, true);
      expect(launcherFor(at)).toEqual({ executable: at.launcher, args: [] });
      expect(launcherFor(at, true)).toEqual({ executable: at.execPath, args: [] });
      expect(packageLauncher({ ...at, env: {} })).toBe(at.launcher);
    });
  }

  it("a package from before the launcher starts the program", () => {
    const at = installed("deb", false);
    expect(launcherFor(at)).toEqual({ executable: at.execPath, args: [] });
    expect(packageLauncher({ ...at, env: {} })).toBeUndefined();
  });

  it("the Nix package, whose copied folder holds the Ubuntu package's launcher, never starts it", () => {
    const at = installed("nix", true);
    expect(launcherFor(at).executable).not.toBe(at.launcher);
    expect(packageLauncher({ ...at, env: {} })).toBeUndefined();
  });
});
