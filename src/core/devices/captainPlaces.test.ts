/**
 * Where the captain is and which computer they last used (INF-9312 Part 1,
 * docs/devices.md "Where the captain is"): `CaptainPlaces.place()` returns the
 * structured place for the first mate's `captain_at` line, and
 * `latestComputer()` remembers the last computer window in memory for phone
 * turns, refreshing renames and dropping removed computers.
 */

import { describe, expect, it } from "vitest";
import { asAView } from "../askedFromAView";
import { CaptainPlaces } from "./captainPlaces";

const STUDIO = { id: "device-studio", name: "Studio", system: "macos" as const };
const PHONE = { id: "device-phone", name: "Sam's iPhone", system: "ios" as const };

describe("CaptainPlaces.place and latestComputer", () => {
  it("returns undefined with no paired devices", () => {
    const places = new CaptainPlaces({
      devices: () => [],
      homeName: () => "Sam's MacBook Pro",
      now: () => 1_000,
    });
    expect(places.during(() => places.place())).toBeUndefined();
    expect(places.latestComputer()).toBeUndefined();
  });

  it("names this computer, a controlling computer, and a phone with the last computer used", () => {
    let clock = 1_000;
    const devices: Array<{ id: string; name: string; system: "macos" | "ios" }> = [STUDIO, PHONE];
    const places = new CaptainPlaces({
      devices: () => devices,
      homeName: () => "Sam's MacBook Pro",
      now: () => clock,
    });

    // Phone before any computer input omits lastComputer.
    const firstPhone = asAView(() => places.during(() => places.place()), { view: PHONE.id });
    expect(firstPhone).toEqual({ kind: "phone", name: "Sam's iPhone" });

    // Local window records this computer.
    clock = 5_000;
    const home = places.during(() => places.place());
    expect(home).toEqual({ kind: "home", name: "Sam's MacBook Pro" });
    expect(places.latestComputer()).toEqual({
      kind: "home",
      name: "Sam's MacBook Pro",
      at: 5_000,
    });

    // Controlling computer records Studio, and a phone turn after it sees Studio.
    clock = 10_000;
    const studio = asAView(() => places.during(() => places.place()), { view: STUDIO.id });
    expect(studio).toEqual({ kind: "computer", id: STUDIO.id, name: "Studio" });
    expect(places.latestComputer()).toEqual({
      kind: "computer",
      id: STUDIO.id,
      name: "Studio",
      at: 10_000,
    });

    clock = 70_000;
    const phoneAfterStudio = asAView(() => places.during(() => places.place()), {
      view: PHONE.id,
    });
    expect(phoneAfterStudio).toEqual({
      kind: "phone",
      name: "Sam's iPhone",
      lastComputer: { kind: "computer", id: STUDIO.id, name: "Studio", at: 10_000 },
    });

    // Phone input does not overwrite latestComputer.
    expect(places.latestComputer()?.kind).toBe("computer");
  });

  it("refreshes a renamed computer and drops a removed one from latestComputer", () => {
    let devices = [{ ...STUDIO }, { ...PHONE }];
    const places = new CaptainPlaces({
      devices: () => devices,
      homeName: () => "Sam's MacBook Pro",
      now: () => 20_000,
    });

    asAView(() => places.during(() => places.place()), { view: STUDIO.id });
    devices = [{ ...STUDIO, name: "Desk Studio" }, { ...PHONE }];
    expect(places.latestComputer()).toEqual({
      kind: "computer",
      id: STUDIO.id,
      name: "Desk Studio",
      at: 20_000,
    });

    devices = [{ ...PHONE }];
    expect(places.latestComputer()).toBeUndefined();
    const phoneAfterRemoval = asAView(() => places.during(() => places.place()), {
      view: PHONE.id,
    });
    expect(phoneAfterRemoval).toEqual({ kind: "phone", name: "Sam's iPhone" });
  });
});
