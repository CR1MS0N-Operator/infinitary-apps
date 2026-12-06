import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { resolveUpdateChannel, UPDATE_CHANNEL_MARKER } from "./updateChannels";
import { chooseUpdateChannel, rememberUpdateChannel } from "./updateDownload";

const marker = (root: string) =>
  JSON.parse(readFileSync(join(root, UPDATE_CHANNEL_MARKER), "utf8"));

// INF-8407: a channel chosen in Settings on Windows or Linux holds through
// later versions, as a Mac's does, while an update the app installs on its
// own still remembers its channel only for the version it installed.
describe("the channel an update remembers", () => {
  it("keeps a chosen Stable through an update and a later alpha installed by hand", async () => {
    const root = scratchDir("infinitary-update-root-");
    await chooseUpdateChannel(root, "stable");
    await rememberUpdateChannel(root, "stable", "0.8.14");
    expect(marker(root)).toEqual({ schemaVersion: 1, channel: "stable" });
    expect(resolveUpdateChannel(root, "0.8.15-alpha.1")).toBe("stable");
  });

  it("names the installed version when nobody chose a channel", async () => {
    const root = scratchDir("infinitary-update-root-");
    await rememberUpdateChannel(root, "alpha", "0.8.14");
    expect(marker(root)).toEqual({ schemaVersion: 1, channel: "alpha", version: "0.8.14" });
    expect(resolveUpdateChannel(root, "0.8.15")).toBe("stable");
  });

  it("replaces a chosen channel with the one an update came from when they differ", async () => {
    const root = scratchDir("infinitary-update-root-");
    writeFileSync(
      join(root, UPDATE_CHANNEL_MARKER),
      JSON.stringify({ schemaVersion: 1, channel: "stable" }),
    );
    await rememberUpdateChannel(root, "alpha", "0.8.14-alpha.106");
    expect(marker(root)).toEqual({
      schemaVersion: 1,
      channel: "alpha",
      version: "0.8.14-alpha.106",
    });
  });
});
