import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { JoinedHome } from "@core/devices/joinedHome";
import { DEFAULT_SHELL_PREFERENCES, type ShellPreferences } from "@shared/preferences";
import { expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { answerOwnLook } from "./viewBackend";
import { ViewLook } from "./viewLook";

/** A look kept on this Mac at size 110, whose next write fails: `appearance.json` is a folder now. */
function obstructed(): { look: ViewLook; told: ShellPreferences[] } {
  const dir = scratchDir("view-look-");
  const told: ShellPreferences[] = [];
  const look = new ViewLook(new JoinedHome(dir), (value) => told.push(value));
  const { appearance } = DEFAULT_SHELL_PREFERENCES;
  answerOwnLook(look, "inf:settings:appearance:set", [{ ...appearance, size: 110 }]);
  expect(new ViewLook(new JoinedHome(dir), () => {}).get().appearance.size).toBe(110);
  rmSync(join(dir, "appearance.json"));
  mkdirSync(join(dir, "appearance.json"));
  told.length = 0;
  return { look, told };
}

// INF-8433: the controlling window kept and showed a size its local write never saved, so
// Settings could not show its refusal and the saved look again.
it("refuses the controlling window's appearance save when this Mac cannot write it", () => {
  const { look, told } = obstructed();
  const tried = { ...look.get().appearance, size: 125 as const };
  expect(() => answerOwnLook(look, "inf:settings:appearance:set", [tried])).toThrow();
  expect(look.get().appearance.size).toBe(110);
  expect(told).toEqual([]);
});

it("refuses the controlling window's layout save when this Mac cannot write it", () => {
  const { look, told } = obstructed();
  const was = look.get().layout;
  const tried = { ...was, focusedProjectId: "project-1" };
  expect(() => answerOwnLook(look, "inf:settings:layout:set", [tried])).toThrow();
  expect(look.get().layout).toEqual(was);
  expect(told).toEqual([]);
});

// The beside window's look is kept by the first mate it follows; this Mac's copy only keeps
// drawing with it, so a failed copy stays quiet (docs/run.md, "The window opened beside it").
it("still follows the first mate's kept appearance when this Mac cannot copy it", () => {
  const { look, told } = obstructed();
  const kept = { ...look.get().appearance, size: 125 as const };
  expect(look.followAppearance(kept)).toEqual(kept);
  expect(look.get().appearance.size).toBe(125);
  expect(told.at(-1)?.appearance.size).toBe(125);
});
