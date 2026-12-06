import { runbookGatesOf } from "@shared/surfaces";
import { describe, expect, it } from "vitest";
import batchesManifest from "../../../resources/runbooks/batches/panel/manifest.json" with {
  type: "json",
};
import { appPanelChangeGrant } from "./appPanelsServed";

// Intent: the approved plan's "the Batches panel and the first mate both call" one catalog line,
// with the panel's manifest granting `project-batch-control` and `project-batch-answer`. An app
// panel ships with the app, so its manifest is its grant, and only while the panel is open.
describe("an app panel's change grant", () => {
  const gates = (batchesOn: boolean) => ({
    knowledge: false,
    automation: false,
    ...runbookGatesOf([{ id: "batches", source: "builtin", enabled: batchesOn }]),
  });

  it("grants the Batches panel the changes its manifest names, under its title, while its runbook is on", () => {
    for (const action of ["project-batch-control", "project-batch-answer"])
      expect(appPanelChangeGrant(gates(true), "batches-panel", action)).toBe(batchesManifest.title);
  });

  it("grants nothing its manifest does not name, nothing while the panel is closed, and nothing to an unknown panel", () => {
    expect(appPanelChangeGrant(gates(true), "batches-panel", "theme")).toBeNull();
    expect(appPanelChangeGrant(gates(false), "batches-panel", "project-batch-control")).toBeNull();
    expect(appPanelChangeGrant(gates(true), "look", "project-batch-control")).toBeNull();
  });
});
